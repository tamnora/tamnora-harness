import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { setHome, ensureApp, writeApp, makeUser } from '../../core/src/index.js';
import { isLoopback, localOk } from '../src/lib/workspace.js';
import { loginClear } from '../src/auth.js';

const fakeProvider = {
  id: 'fake',
  async streamChat(_config, { onEvent }) {
    onEvent?.({ type: 'text', delta: 'hola', full: 'hola' });
    return { content: 'hola', reasoning: '', toolCalls: [] };
  },
};

async function startServer(overrides = {}) {
  const cwd = overrides.cwd ?? (await mkdtemp(path.join(tmpdir(), 'tamnora-sec-')));
  setHome(cwd);
  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
    resolveProvider: () => ({ provider: fakeProvider, config: {} }),
    ...overrides,
  });
  const info = await instance.listen({ port: 0 });
  return { instance, base: info.url, port: info.port, cwd, home: cwd };
}

test('isLoopback solo acepta direcciones de loopback', () => {
  for (const good of ['127.0.0.1', '127.9.9.9', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1']) {
    assert.ok(isLoopback(good), good);
  }
  for (const bad of ['192.168.1.5', '::ffff:192.168.1.5', '', null, 'fe80::1']) {
    assert.ok(!isLoopback(bad), String(bad));
  }
});

test('localOk exige loopback en remoteAddress', () => {
  const fake = (remote) => ({ socket: { remoteAddress: remote } });
  assert.ok(localOk(fake('127.0.0.1')));
  assert.ok(!localOk(fake('192.168.1.5')));
  // localAddress (la direccion de bind) ya no engana.
  assert.ok(!localOk({ socket: { remoteAddress: '10.0.0.8', localAddress: '127.0.0.1' } }));
});


test('el lockout de login no se esquiva falsificando X-Forwarded-For', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sec-lock-'));
  setHome(cwd);
  const app = ensureApp();
  app.user = makeUser('locktest', 'secreto123');
  writeApp(app);

  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
    resolveProvider: () => ({ provider: fakeProvider, config: {} }),
  });
  const info = await instance.listen({ port: 0 });
  const base = info.url;
  try {
    const attempt = (xff) =>
      fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(xff ? { 'x-forwarded-for': xff } : {}) },
        body: JSON.stringify({ username: 'locktest', password: 'mala' }),
      });

    for (let i = 0; i < 5; i++) {
      await attempt(i % 2 ? '203.0.113.1' : '203.0.113.2');
    }
    const lockedPlain = await attempt();
    assert.equal(lockedPlain.status, 429);

    const lockedSpoof = await attempt('198.51.100.7');
    assert.equal(lockedSpoof.status, 429, 'XFF falsificado no resetea el contador');
  } finally {
    loginClear({ socket: { remoteAddress: '127.0.0.1' } });
    await instance.close();
  }
});

/** Request crudo para poder fijar headers que `fetch` no deja (Host, Origin). */
function rawRequest({ port, path: reqPath, method = 'GET', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers },
      },
      (res) => {
        let out = '';
        res.on('data', (c) => (out += c));
        res.on('end', () => resolve({ status: res.statusCode, body: out }));
      }
    );
    req.on('error', reject);
    req.end(body);
  });
}

test('las mutaciones rechazan un Origin ajeno, con o sin auth (CSRF drive-by)', async () => {
  const { instance, port } = await startServer();
  try {
    const shell = (headers) =>
      rawRequest({
        port,
        path: '/api/shell',
        method: 'POST',
        headers,
        body: JSON.stringify({ command: 'echo pwned' }),
      });

    // Una web maliciosa: simple request con Origin ajeno no ejecuta nada.
    const driveBy = await shell({ Origin: 'https://evil.example' });
    assert.equal(driveBy.status, 403, 'Origin ajeno bloqueado');

    const nullOrigin = await shell({ Origin: 'null' });
    assert.equal(nullOrigin.status, 403, 'Origin: null bloqueado');

    // Mismo origen (la consola) y clientes sin navegador (CLI) siguen pasando.
    const sameOrigin = await shell({ Origin: `http://127.0.0.1:${port}` });
    assert.equal(sameOrigin.status, 200, 'mismo origen permitido');
    assert.match(sameOrigin.body, /pwned/);

    const noOrigin = await shell({});
    assert.equal(noOrigin.status, 200, 'cliente sin Origin (no navegador) permitido');
  } finally {
    await instance.close();
  }
});

test('el Host de un dominio ajeno se rechaza (DNS rebinding)', async () => {
  const { instance, port } = await startServer();
  try {
    const health = (host) => rawRequest({ port, path: '/api/health', headers: { Host: host } });

    const rebinding = await health('evil.example:8080');
    assert.equal(rebinding.status, 403, 'Host de un dominio ajeno bloqueado');

    const local = await health('127.0.0.1');
    assert.equal(local.status, 200, 'IP literal permitida');

    const named = await health('mi-pc.tailnet.ts.net');
    assert.equal(named.status, 200, 'dominio de tailscale permitido');
  } finally {
    await instance.close();
  }
});

test('el lockout de login no se esquiva rotando el username', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-sec-lock2-'));
  setHome(cwd);
  const app = ensureApp();
  app.user = makeUser('locktest2', 'secreto123');
  writeApp(app);

  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
    resolveProvider: () => ({ provider: fakeProvider, config: {} }),
  });
  const info = await instance.listen({ port: 0 });
  const base = info.url;
  try {
    const attempt = (username) =>
      fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'mala' }),
      });

    // Cada intento con un nombre distinto: el contador es por IP, no por usuario.
    for (let i = 0; i < 5; i++) {
      const res = await attempt(`intruso${i}`);
      assert.equal(res.status, 401, `intento ${i} sin bloquear todavia`);
    }
    const locked = await attempt('locktest2');
    assert.equal(locked.status, 429, 'tras 5 fallos el bloqueo aplica a toda la IP');
  } finally {
    loginClear({ socket: { remoteAddress: '127.0.0.1' } });
    await instance.close();
  }
});
