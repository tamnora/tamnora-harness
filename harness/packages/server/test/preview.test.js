import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { setHome, bridgeStatePath } from '../../core/src/index.js';

async function startServer() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-preview-'));
  setHome(cwd);
  // provider "none": la ruta no lanza un tunel real en los tests.
  await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify({ preview: { provider: 'none' } }));
  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
    telegram: false,
  });
  const info = await instance.listen({ port: 0 });
  return { instance, base: info.url, cwd };
}

/** Deja un bridge.json apuntando a un tunel publico vivo (este proceso). */
async function fakePublicTunnel() {
  await writeFile(
    bridgeStatePath(),
    `${JSON.stringify({ pid: process.pid, url: 'https://fake.tunnelmole.net', provider: 'tunnelmole', port: 4517 })}\n`
  );
}

async function clearTunnel() {
  try {
    await unlink(bridgeStatePath());
  } catch {
    /* nada */
  }
}

test('GET /api/preview arranca sin tunel', async () => {
  const { instance, base } = await startServer();
  try {
    const data = await (await fetch(`${base}/api/preview`)).json();
    assert.equal(data.tunnel, null);
  } finally {
    await clearTunnel();
    await instance.close();
  }
});

test('POST/GET/DELETE /api/preview/tunnel mantiene el estado', async () => {
  const { instance, base } = await startServer();
  try {
    const post = await fetch(`${base}/api/preview/tunnel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port: 8080 }),
    });
    assert.equal(post.status, 200);
    const created = await post.json();
    assert.equal(created.tunnel.port, 8080);
    assert.equal(created.tunnel.provider, 'none');

    const got = await (await fetch(`${base}/api/preview`)).json();
    assert.equal(got.tunnel.port, 8080);

    const del = await fetch(`${base}/api/preview/tunnel`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    const after = await (await fetch(`${base}/api/preview`)).json();
    assert.equal(after.tunnel, null);
  } finally {
    await clearTunnel();
    await instance.close();
  }
});

test('POST /api/preview/tunnel rechaza un puerto invalido', async () => {
  const { instance, base } = await startServer();
  try {
    const post = await fetch(`${base}/api/preview/tunnel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port: 0 }),
    });
    assert.equal(post.status, 400);
  } finally {
    await clearTunnel();
    await instance.close();
  }
});

test('con un tunel publico activo el preview queda cerrado para no locales', async () => {
  const { instance, base } = await startServer();
  try {
    await fakePublicTunnel();
    await new Promise((resolve) => setTimeout(resolve, 1100));

    const post = await fetch(`${base}/api/preview/tunnel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port: 8080 }),
    });
    assert.equal(post.status, 403);

    const del = await fetch(`${base}/api/preview/tunnel`, { method: 'DELETE' });
    assert.equal(del.status, 403);
  } finally {
    await clearTunnel();
    await instance.close();
  }
});
