// Recargas operativas desde la consola: reiniciar el server y abrir el puente.
// El spawn y tailscale se inyectan (como `spawnUpdater` en el update) para no
// matar el proceso de test ni depender de tener tailscale instalado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { setHome } from '../../core/src/index.js';

async function startServer() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-reload-'));
  setHome(cwd);
  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
    resolveProvider: () => ({ provider: { id: 'fake' }, config: {} }),
  });
  const info = await instance.listen({ port: 0 });
  return { instance, base: info.url };
}

test('POST /api/server/restart dispara el relanzador y responde 202', async () => {
  const { instance, base } = await startServer();
  let called = null;
  instance.ctx.spawnRestarter = (options) => {
    called = options;
    return { ok: true, pid: 1234 };
  };
  instance.ctx.shutdown = async () => {};
  try {
    const res = await fetch(`${base}/api/server/restart`, { method: 'POST' });
    assert.equal(res.status, 202);
    const data = await res.json();
    assert.equal(data.restarting, true);
    assert.ok(called);
    assert.equal(called.pid, process.pid);
    assert.ok(Array.isArray(called.argv) && called.argv.length > 0, 'el relanzador necesita el argv del server');
  } finally {
    await instance.close();
  }
});

test('POST /api/server/restart falla claro si no puede lanzar el relanzador', async () => {
  const { instance, base } = await startServer();
  instance.ctx.spawnRestarter = () => ({ ok: false, error: 'no arranco' });
  try {
    const res = await fetch(`${base}/api/server/restart`, { method: 'POST' });
    assert.equal(res.status, 500);
    const data = await res.json();
    assert.match(data.error, /no arranco/);
  } finally {
    await instance.close();
  }
});

test('POST /api/bridge/reload reinicia el puente y devuelve la URL', async () => {
  const { instance, base } = await startServer();
  const eventos = [];
  instance.ctx.tunnelStop = async () => {
    eventos.push('stop');
  };
  instance.ctx.tunnelStart = async (port) => {
    eventos.push(`start:${port}`);
    return { url: 'https://demo.ts.net', provider: 'tailscale' };
  };
  try {
    const res = await fetch(`${base}/api/bridge/reload`, { method: 'POST' });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.url, 'https://demo.ts.net');
    assert.deepEqual(eventos, ['stop', `start:${instance.ctx.serverInfo.port}`], 'apaga y vuelve a publicar el puerto del server');
  } finally {
    await instance.close();
  }
});

test('POST /api/bridge/reload expone el fallo de tailscale como 502', async () => {
  const { instance, base } = await startServer();
  instance.ctx.tunnelStop = async () => {};
  instance.ctx.tunnelStart = async () => {
    throw new Error('Tailscale no esta conectado.');
  };
  try {
    const res = await fetch(`${base}/api/bridge/reload`, { method: 'POST' });
    assert.equal(res.status, 502);
    const data = await res.json();
    assert.match(data.error, /Tailscale/);
  } finally {
    await instance.close();
  }
});
