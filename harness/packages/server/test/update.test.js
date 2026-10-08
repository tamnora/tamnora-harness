import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { setHome } from '../../core/src/index.js';
import { clearUpdateCache } from '../src/lib/update.js';

async function startServer() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-update-'));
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

/** `fetch` que solo intercepta el registro npm; el resto va al server real. */
function fakeRegistry(version, original) {
  return async (url, opts) => {
    if (String(url).includes('registry.npmjs.org')) {
      return { ok: true, json: async () => ({ 'dist-tags': { latest: version } }) };
    }
    return original(url, opts);
  };
}

test('GET /api/update informa cuando hay version nueva', async () => {
  clearUpdateCache();
  const { instance, base } = await startServer();
  const original = global.fetch;
  global.fetch = fakeRegistry('99.0.0', original);
  try {
    const data = await (await fetch(`${base}/api/update`)).json();
    assert.equal(data.latest, '99.0.0');
    assert.equal(data.updateAvailable, true);
    assert.match(data.current, /^\d+\.\d+\.\d+/);
  } finally {
    global.fetch = original;
    await instance.close();
  }
});

test('GET /api/update no rompe si no hay red', async () => {
  clearUpdateCache();
  const { instance, base } = await startServer();
  const original = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).includes('registry.npmjs.org')) throw new Error('offline');
    return original(url, opts);
  };
  try {
    const data = await (await fetch(`${base}/api/update`)).json();
    assert.equal(data.updateAvailable, false);
    assert.equal(data.latest, '');
    assert.ok(data.error);
  } finally {
    global.fetch = original;
    await instance.close();
  }
});

test('POST /api/update dispara el actualizador y responde 202', async () => {
  clearUpdateCache();
  const { instance, base } = await startServer();
  const original = global.fetch;
  global.fetch = fakeRegistry('99.0.0', original);
  let called = null;
  instance.ctx.spawnUpdater = (options) => {
    called = options;
    return { ok: true, pid: 1234 };
  };
  instance.ctx.shutdown = async () => {};
  try {
    const res = await fetch(`${base}/api/update`, { method: 'POST' });
    assert.equal(res.status, 202);
    const data = await res.json();
    assert.equal(data.updating, true);
    assert.match(data.from, /^\d+\.\d+\.\d+/);
    assert.equal(data.to, '99.0.0');
    assert.ok(called);
    assert.equal(called.target, '99.0.0');
    assert.equal(called.pid, process.pid);
    assert.equal(typeof called.cwd, 'string');
  } finally {
    global.fetch = original;
    await instance.close();
  }
});
