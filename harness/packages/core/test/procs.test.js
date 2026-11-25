import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadProjectProcs, saveProjectProcs, PROCS_FILE } from '../src/procs/project.js';
import { killPort, portInfo, probeLocalPort } from '../src/procs/kill.js';
import { detectProcCandidates } from '../src/procs/suggest.js';
import { procState } from '../src/procs/state.js';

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

test('probeLocalPort distingue un puerto con alguien escuchando de uno vacio', async (t) => {
  const free = await probeLocalPort(48599);
  assert.equal(free.listening, false);
  await assert.rejects(() => probeLocalPort(0), /Puerto inválido/);

  const port = 49000 + Math.floor(Math.random() * 1000);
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
  const alive = await probeLocalPort(port);
  assert.equal(alive.listening, true);
  assert.equal(alive.port, port);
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

test('procState resume el estado visible de un dev server', () => {
  assert.equal(procState({ running: true, port: 5173, listening: false }), 'starting');
  assert.equal(procState({ running: true, port: 5173, listening: true }), 'ready');
  assert.equal(procState({ running: true, port: null }), 'ready', 'sin puerto no hay nada que esperar');
  assert.equal(procState({ running: false, status: 'stopped' }), 'stopped');
  assert.equal(procState({ running: false, status: 'exited' }), 'stopped');
  assert.equal(procState({ running: false, status: 'error' }), 'failed');
  assert.equal(procState({ running: false, status: 'exit 1' }), 'failed');
  assert.equal(procState({}), 'stopped');
});

test('detectProcCandidates sugiere los dev servers del monorepo', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-suggest-'));
  await writeFile(path.join(root, 'pnpm-lock.yaml'), '');
  await mkdir(path.join(root, 'apps', 'web'), { recursive: true });
  await mkdir(path.join(root, 'apps', 'api'), { recursive: true });
  await writeFile(
    path.join(root, 'apps', 'web', 'package.json'),
    JSON.stringify({ name: '@luma/web', scripts: { dev: 'vite' }, devDependencies: { vite: '^6' } })
  );
  await writeFile(
    path.join(root, 'apps', 'api', 'package.json'),
    JSON.stringify({ name: '@luma/api', scripts: { dev: 'tsx watch src/server.ts' }, devDependencies: { tsx: '^4' } })
  );
  // Sin script dev no se sugiere nada.
  await mkdir(path.join(root, 'lib'), { recursive: true });
  await writeFile(path.join(root, 'lib', 'package.json'), JSON.stringify({ name: 'lib', scripts: { build: 'tsc' } }));

  const found = detectProcCandidates(root);
  assert.equal(found.length, 2);
  const web = found.find((entry) => entry.dir === 'apps/web');
  assert.equal(web.label, 'web');
  assert.equal(web.command, 'pnpm');
  assert.equal(web.port, 5173, 'vite usa 5173');
  assert.deepEqual(web.args, ['dev']);
  assert.equal(found.find((entry) => entry.dir === 'apps/api').port, 3000);
});

test('saveProjectProcs valida y escribe el archivo del proyecto', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-save-'));
  await mkdir(path.join(root, 'apps', 'web'), { recursive: true });

  const saved = saveProjectProcs(root, [
    { label: 'web', dir: 'apps/web', command: 'pnpm', args: ['exec', 'vite', '--host', '127.0.0.1'], port: 5173 },
    { command: 'node', args: ['x.mjs'] },
  ]);
  assert.equal(saved.length, 2);
  assert.equal(saved[0].dir, 'apps/web');
  assert.equal(saved[0].port, 5173);
  assert.equal(saved[1].dir, '.');
  assert.ok(!('port' in saved[1]));

  const onDisk = JSON.parse(readFileSync(path.join(root, PROCS_FILE), 'utf8'));
  assert.equal(onDisk.processes.length, 2);
  assert.equal(loadProjectProcs(root).length, 2, 'lo guardado se vuelve a leer igual');

  assert.throws(() => saveProjectProcs(root, [{ command: 'pnpm', dir: '..' }]), /fuera del proyecto/);
  assert.throws(() => saveProjectProcs(root, [{ command: 'pnpm', dir: 'no-existe' }]), /no existe/);
  assert.throws(() => saveProjectProcs(root, [{ args: [] }]), /falta "command"/);
  assert.throws(() => saveProjectProcs(root, [{ command: 'a', port: 70000 }]), /entre 1 y 65535/);
  assert.throws(() => saveProjectProcs(root, [{ command: 'a', args: 'dev' }]), /"args" tiene que ser una lista/);
  assert.throws(() => saveProjectProcs(root, 'nope'), /tiene que ser una lista/);
});

