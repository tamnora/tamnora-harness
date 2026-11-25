import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { pickHttpsPort, previewHttpsPorts } from '../src/routes/preview.js';
import { setHome } from '../../core/src/index.js';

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

test('GET /api/preview arranca sin tunel', async () => {
  const { instance, base } = await startServer();
  try {
    const data = await (await fetch(`${base}/api/preview`)).json();
    assert.equal(data.tunnel, null);
  } finally {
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
    await instance.close();
  }
});

test('dos puertos quedan expuestos a la vez y se cierra uno solo', async () => {
  const { instance, base } = await startServer();
  try {
    for (const port of [5173, 3000]) {
      const post = await fetch(`${base}/api/preview/tunnel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ port }),
      });
      assert.equal(post.status, 200);
    }
    const all = await (await fetch(`${base}/api/preview`)).json();
    assert.equal(all.tunnels.length, 2, 'los dos tuneles conviven');
    assert.deepEqual(all.tunnels.map((t) => t.port).sort(), [3000, 5173]);

    const del = await fetch(`${base}/api/preview/tunnel?port=5173`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    const after = await (await fetch(`${base}/api/preview`)).json();
    assert.equal(after.tunnels.length, 1, 'cerrar uno no voltea el otro');
    assert.equal(after.tunnels[0].port, 3000);
  } finally {
    await instance.close();
  }
});

test('exponer dos veces el mismo puerto no duplica el tunel', async () => {
  const { instance, base } = await startServer();
  try {
    const body = JSON.stringify({ port: 5173 });
    const headers = { 'Content-Type': 'application/json' };
    await fetch(`${base}/api/preview/tunnel`, { method: 'POST', headers, body });
    const again = await fetch(`${base}/api/preview/tunnel`, { method: 'POST', headers, body });
    assert.equal(again.status, 200);
    const all = await (await fetch(`${base}/api/preview`)).json();
    assert.equal(all.tunnels.length, 1);
  } finally {
    await instance.close();
  }
});

test('DELETE de un puerto sin tunel responde 404', async () => {
  const { instance, base } = await startServer();
  try {
    const del = await fetch(`${base}/api/preview/tunnel?port=9999`, { method: 'DELETE' });
    assert.equal(del.status, 404);
  } finally {
    await instance.close();
  }
});

test('el pool de puertos HTTPS nunca usa 443 y no repite', async () => {
  assert.deepEqual(previewHttpsPorts({ preview: { tailscalePorts: [8443, 10000] } }), [8443, 10000]);
  assert.deepEqual(previewHttpsPorts({ preview: { tailscalePort: 8443 } }), [8443]);
  assert.deepEqual(previewHttpsPorts({ preview: { tailscalePorts: [443, 443, 8443] } }), [8443]);
  assert.deepEqual(previewHttpsPorts({}), [8443, 10000]);

  assert.equal(pickHttpsPort([8443, 10000], [], []), 8443);
  assert.equal(pickHttpsPort([8443, 10000], [8443], []), 10000);
  assert.equal(pickHttpsPort([8443, 10000], [8443], [10000]), 0, 'sin libres devuelve 0');
});
