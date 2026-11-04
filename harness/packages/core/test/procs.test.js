import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadProjectProcs, PROCS_FILE } from '../src/procs/project.js';
import { killPort, portInfo } from '../src/procs/kill.js';

async function waitForPort(port, attempts = 50) {
  for (let i = 0; i < attempts; i++) {
    const ok = await new Promise((resolve) => {
      const socket = net.connect({ port, host: '127.0.0.1' });
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
    });
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('el puerto no abrió');
}

test('killPort rejects invalid ports', async () => {
  await assert.rejects(() => killPort(0), /Puerto inválido/);
  await assert.rejects(() => killPort(70000), /Puerto inválido/);
  await assert.rejects(() => killPort('abc'), /Puerto inválido/);
});

test('killPort terminates the process listening on a port', async (t) => {
  const port = 47000 + Math.floor(Math.random() * 1000);
  const script = `const http=require('node:http');http.createServer((q,r)=>r.end('ok')).listen(${port},'127.0.0.1');setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['-e', script], { stdio: 'ignore', windowsHide: true });
  t.after(() => {
    try {
      child.kill('SIGKILL');
    } catch {
      // already gone
    }
  });
  await waitForPort(port);

  const result = await killPort(port);
  assert.ok(result.pids.length >= 1, 'debería encontrar el PID');
  assert.ok(result.killed.length >= 1, 'debería matar el proceso');

  await new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode) return resolve();
    child.once('exit', resolve);
    setTimeout(resolve, 3000);
  });
  assert.ok(child.exitCode !== null || child.signalCode, 'el hijo debería haber terminado');
});

test('loadProjectProcs devuelve [] si el proyecto no declara procesos', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  assert.deepEqual(loadProjectProcs(dir), []);
});

test('loadProjectProcs reads .tamnora/procs.json and confines dir to the root', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await mkdir(path.join(dir, '.tamnora'), { recursive: true });
  await mkdir(path.join(dir, 'backend'));
  await writeFile(
    path.join(dir, PROCS_FILE),
    JSON.stringify({
      processes: [
        { label: 'backend', dir: 'backend', command: 'node', args: ['index.js'], port: 3000 },
        { label: 'afuera', dir: '..', command: 'node', args: ['evil.js'] },
        { label: 'sin dir', command: 'npm', args: ['run', 'dev'] },
      ],
    })
  );

  const chips = loadProjectProcs(dir);
  assert.equal(chips.length, 2, 'descarta el dir que se escapa');
  assert.equal(chips[0].cwd, path.join(dir, 'backend'));
  assert.equal(chips[0].port, 3000);
  assert.equal(chips[0].source, 'project');
  assert.equal(chips[1].cwd, dir);
  assert.ok(chips.every((c) => c.source === 'project'));
});

test('portInfo reports whether a port is listening', async (t) => {
  const free = await portInfo(47599);
  assert.equal(free.listening, false);
  assert.deepEqual(free.pids, []);
  await assert.rejects(() => portInfo(0), /Puerto inválido/);

  const port = 48000 + Math.floor(Math.random() * 1000);
  const script = `const http=require('node:http');http.createServer((q,r)=>r.end('ok')).listen(${port},'127.0.0.1');setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['-e', script], { stdio: 'ignore', windowsHide: true });
  t.after(() => {
    try {
      child.kill('SIGKILL');
    } catch {
      // already gone
    }
  });
  await waitForPort(port);
  const info = await portInfo(port);
  assert.equal(info.port, port);
  assert.equal(info.listening, true);
  assert.ok(info.pids.length >= 1);
});
