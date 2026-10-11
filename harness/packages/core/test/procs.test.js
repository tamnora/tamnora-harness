import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { detectProcs, loadProjectProcs, packageManager, DEFAULT_PROCESS_ALLOW, PROCS_FILE } from '../src/procs/detect.js';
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

test('detectProcs finds node dev scripts with the right package manager', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'vite', test: 'x' } }));
  await writeFile(path.join(dir, 'pnpm-lock.yaml'), '');
  assert.equal(packageManager(dir), 'pnpm');

  const chips = detectProcs(dir);
  const dev = chips.find((c) => c.command === 'pnpm' && c.args.includes('dev'));
  assert.ok(dev);
  assert.equal(dev.cwd, dir);
  assert.ok(DEFAULT_PROCESS_ALLOW.includes('pnpm'));
});

test('detectProcs falls back to npm and detects php entrypoints', async () => {
  const nodeDir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await writeFile(path.join(nodeDir, 'package.json'), JSON.stringify({ scripts: { start: 'node app.js' } }));
  assert.equal(packageManager(nodeDir), 'npm');
  assert.ok(detectProcs(nodeDir).some((c) => c.command === 'npm' && c.args.includes('start')));

  const phpDir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await mkdir(path.join(phpDir, 'public'));
  await writeFile(path.join(phpDir, 'public', 'index.php'), '<?php');
  const chips = detectProcs(phpDir);
  const php = chips.find((c) => c.command === 'php');
  assert.ok(php);
  assert.equal(php.args[0], '-S');
});

test('detectProcs offers a static server for plain HTML sites', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await writeFile(path.join(dir, 'index.html'), '<h1>hola</h1>');
  const chips = detectProcs(dir);
  const staticChip = chips.find((c) => c.port && c.args.some((a) => a.endsWith('static-server.mjs')));
  assert.ok(staticChip);
  assert.equal(staticChip.cwd, dir);
  assert.ok(staticChip.args.includes(dir));
});

test('detectProcs does not add the static chip when there is a dev script', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await writeFile(path.join(dir, 'index.html'), '<h1>hola</h1>');
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
  assert.ok(!detectProcs(dir).some((c) => c.args.some((a) => String(a).endsWith('static-server.mjs'))));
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

test('detectProcs puts project chips first and dedupes against auto-detection', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-proc-'));
  await mkdir(path.join(dir, '.tamnora'), { recursive: true });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
  await writeFile(
    path.join(dir, PROCS_FILE),
    JSON.stringify({
      processes: [
        { label: 'backend', command: 'node', args: ['server.js'], port: 3000 },
        { label: 'dev repetido', command: 'npm', args: ['run', 'dev'] },
      ],
    })
  );

  const chips = detectProcs(dir);
  assert.equal(chips[0].source, 'project');
  assert.equal(chips[0].command, 'node');
  const devChips = chips.filter((c) => c.command === 'npm' && c.args.join(' ') === 'run dev');
  assert.equal(devChips.length, 1, 'el chip manual gana al autodetectado');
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
