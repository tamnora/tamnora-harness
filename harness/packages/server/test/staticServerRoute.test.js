// `POST /api/static-server`: arranca un servidor real, sirve la carpeta pedida y
// queda registrado en procs. También cubre validaciones y el listado de carpetas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function fetchTextWithRetry(url, tries = 40) {
  let last = null;
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.text();
      last = new Error(`HTTP ${res.status}`);
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw last ?? new Error('no respondio');
}

async function project() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-static-'));
  await writeFile(path.join(cwd, 'index.html'), '<h1>raiz</h1>');
  await mkdir(path.join(cwd, 'website'));
  await writeFile(path.join(cwd, 'website', 'index.html'), '<h1>sitio</h1>');
  await mkdir(path.join(cwd, 'website', 'assets'));
  await mkdir(path.join(cwd, 'node_modules'));
  return cwd;
}

test('sirve una carpeta del proyecto y registra el proceso', async () => {
  const cwd = await project();
  const { instance, base } = await startServer({ cwd });
  try {
    const port = await freePort();
    const res = await fetch(`${base}/api/static-server`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ root: cwd, runtime: 'node', path: 'website', port }),
    });
    assert.equal(res.status, 201);
    const data = await res.json();
    assert.equal(data.port, port);
    assert.equal(data.folder, 'website');
    assert.equal(data.runtime, 'node');
    assert.equal(data.url, `http://127.0.0.1:${port}/`);
    assert.match(await fetchTextWithRetry(data.url), /sitio/);

    const list = await (await fetch(`${base}/api/procs`)).json();
    const proc = list.procs.find((item) => item.port === port);
    assert.ok(proc?.running, 'el proceso no quedo en procs');
    const stop = await fetch(`${base}/api/procs/${proc.id}/stop`, { method: 'POST' });
    assert.equal(stop.status, 200);
  } finally {
    await instance.close();
  }
});

test('rechaza runtime desconocido, carpeta de afuera, carpeta inexistente y puerto ocupado', async () => {
  const cwd = await project();
  const { instance, base } = await startServer({ cwd });
  const post = (body) =>
    fetch(`${base}/api/static-server`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  try {
    assert.equal((await post({ root: cwd, runtime: 'ruby' })).status, 400);
    assert.equal((await post({ root: cwd, runtime: 'node', path: 'no-existe' })).status, 400);
    assert.equal((await post({ root: cwd, runtime: 'node', path: '..' })).status, 400);
    assert.equal((await post({ root: cwd, runtime: 'node', port: 70000 })).status, 400);

    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const busy = blocker.address().port;
    try {
      const res = await post({ root: cwd, runtime: 'node', path: 'website', port: busy });
      assert.equal(res.status, 409);
      assert.match((await res.json()).error, /en uso/);
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  } finally {
    await instance.close();
  }
});

test('GET /api/files/dirs lista subcarpetas y saltea node_modules', async () => {
  const cwd = await project();
  const { instance, base } = await startServer({ cwd });
  try {
    const data = await (await fetch(`${base}/api/files/dirs?root=${encodeURIComponent(cwd)}`)).json();
    const paths = data.dirs.map((dir) => dir.path);
    assert.ok(paths.includes('website'));
    assert.ok(paths.includes('website/assets'));
    assert.ok(!paths.some((item) => item.startsWith('node_modules')));
  } finally {
    await instance.close();
  }
});
