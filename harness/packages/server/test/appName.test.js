// Nombre de la app instalada (PWA): el manifest se arma en runtime con `appName`
// de `app.json` o, si esta vacio, con el nombre de la PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { setHome, readApp } from '../../core/src/index.js';
import { machineName, resolveAppName, sanitizeAppName } from '../src/lib/appName.js';

const fakeProvider = {
  id: 'fake',
  async streamChat(_config, { onEvent }) {
    onEvent?.({ type: 'text', delta: 'hola', full: 'hola' });
    return { content: 'hola', reasoning: '', toolCalls: [] };
  },
};

async function startServer() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-appname-'));
  setHome(cwd);
  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
    resolveProvider: () => ({ provider: fakeProvider, config: {} }),
  });
  const info = await instance.listen({ port: 0 });
  return { instance, base: info.url };
}

test('sin appName el nombre sale de la PC; con appName manda el elegido', () => {
  assert.equal(machineName('casa-pc.lan'), 'casa-pc');
  assert.deepEqual(resolveAppName({}, 'casa-pc'), {
    name: 'Tamnora Harness · casa-pc',
    shortName: 'casa-pc',
  });
  assert.deepEqual(resolveAppName({ appName: '  Casa   Grande ' }, 'casa-pc'), {
    name: 'Casa Grande',
    shortName: 'Casa Grande',
  });
  assert.equal(sanitizeAppName('x'.repeat(80)).length, 60);
  assert.equal(sanitizeAppName(null), '');
});

test('el manifest toma el nombre de la PC y despues el appName guardado', async () => {
  const { instance, base } = await startServer();
  try {
    const first = await fetch(`${base}/manifest.webmanifest`);
    assert.equal(first.status, 200);
    assert.match(first.headers.get('content-type') ?? '', /manifest\+json/);
    const manifest = await first.json();
    assert.equal(manifest.name, `Tamnora Harness · ${machineName()}`);
    assert.equal(manifest.short_name, machineName());
    assert.equal(manifest.start_url, '/');
    assert.ok(manifest.icons?.length > 0);

    const put = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appName: '  Casa  ' }),
    });
    assert.equal(put.status, 200);
    const settings = (await put.json()).settings;
    assert.equal(settings.appName, 'Casa');
    assert.equal(settings.hostName, machineName());
    assert.equal(readApp().appName, 'Casa');

    const renamed = await (await fetch(`${base}/manifest.webmanifest`)).json();
    assert.equal(renamed.name, 'Casa');
    assert.equal(renamed.short_name, 'Casa');

    const etag = (await fetch(`${base}/manifest.webmanifest`)).headers.get('etag');
    const again = await fetch(`${base}/manifest.webmanifest`, { headers: { 'If-None-Match': etag } });
    assert.equal(again.status, 304);

    await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appName: '' }),
    });
    const back = await (await fetch(`${base}/manifest.webmanifest`)).json();
    assert.equal(back.short_name, machineName());
  } finally {
    await instance.close();
  }
});
