import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';
import { buildCsp, CSP_DIRECTIVES, cspMode } from '../src/lib/securityHeaders.js';

const PUBLIC = new URL('../public/', import.meta.url);

async function serverWithConfig(config) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-csp-'));
  if (config) await writeFile(path.join(cwd, 'tamnora.json'), JSON.stringify(config));
  return startServer({ cwd });
}

test('la consola sale con CSP estricta y cabeceras de endurecimiento', async () => {
  const { instance, base } = await startServer();
  try {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy');
    assert.ok(csp, 'falta Content-Security-Policy');
    assert.match(csp, /(^|;\s*)script-src 'self'(;|$)/);
    assert.ok(!/script-src[^;]*unsafe-(inline|eval)/.test(csp), 'script-src no puede permitir inline ni eval');
    assert.match(csp, /frame-ancestors 'self'/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /base-uri 'self'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(res.headers.get('referrer-policy'), 'same-origin');
  } finally {
    await instance.close();
  }
});

test('la CSP deja pasar lo que la consola necesita: preview embebido y fuentes', () => {
  const csp = buildCsp();
  assert.match(csp, /frame-src http: https:/);
  assert.match(csp, /style-src [^;]*https:\/\/fonts\.googleapis\.com/);
  assert.match(csp, /font-src [^;]*https:\/\/fonts\.gstatic\.com/);
  assert.match(csp, /img-src [^;]*data: blob:/);
  assert.match(csp, /img-src [^;]*https?:/);
  assert.match(csp, /media-src [^;]*blob:/);
  assert.match(csp, /connect-src 'self'(;|$)/);
});

test('la API lleva nosniff pero no CSP (no protege nada en un JSON)', async () => {
  const { instance, base } = await startServer();
  try {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('content-security-policy'), null);
  } finally {
    await instance.close();
  }
});

test('el landing tambien lleva CSP', async () => {
  const { instance, base } = await startServer();
  try {
    const res = await fetch(`${base}/landing/`);
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('content-security-policy'));
  } finally {
    await instance.close();
  }
});

test('server.csp permite pasar a report-only o apagarla', async () => {
  for (const [mode, header, present] of [
    ['report-only', 'content-security-policy-report-only', true],
    ['off', 'content-security-policy', false],
  ]) {
    const { instance, base } = await serverWithConfig({ server: { csp: mode } });
    try {
      const res = await fetch(`${base}/`);
      assert.equal(Boolean(res.headers.get(header)), present, mode);
      if (mode === 'report-only') assert.equal(res.headers.get('content-security-policy'), null);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff', `${mode}: nosniff sigue`);
    } finally {
      await instance.close();
    }
  }
});

test('cspMode ignora valores invalidos y cae a enforce', () => {
  assert.equal(cspMode({}), 'enforce');
  assert.equal(cspMode({ server: { csp: 'banana' } }), 'enforce');
  assert.equal(cspMode({ server: { csp: 'off' } }), 'off');
});

test('ningun directive de la CSP queda vacio', () => {
  for (const [name, sources] of Object.entries(CSP_DIRECTIVES)) {
    assert.ok(sources.length > 0, name);
  }
});

test('el HTML de la consola no tiene scripts ni handlers inline (la CSP los bloquearia)', async () => {
  for (const file of ['index.html', 'landing/index.html']) {
    const html = await readFile(new URL(file, PUBLIC), 'utf8');
    const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)];
    assert.ok(scripts.length > 0, `${file}: sin scripts?`);
    for (const [, attrs] of scripts) {
      assert.match(attrs, /\ssrc=/, `${file}: script inline`);
    }
    assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(html), `${file}: handler inline (onclick=...)`);
  }
});
