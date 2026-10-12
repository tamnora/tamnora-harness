import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { setHome } from '../../core/src/index.js';

const FAKE_MP3 = 'FFF364MP3DEPRUEBA';

/** Frame binario exacto (sin el pool de Buffer, que arrastra bytes ajenos). */
const FAKE_FRAME = new TextEncoder().encode(`Path:audio\r\n${FAKE_MP3}`).buffer;

/** WebSocket falso: entrega un frame de audio y cierra con turn.end. */
class FakeWebSocket {
  constructor() {
    this.listeners = new Map();
    this.binaryType = 'arraybuffer';
    setTimeout(() => {
      this.fire('open', {});
      this.fire('message', FAKE_FRAME);
      this.fire('message', 'X-RequestId:1\r\nPath:turn.end\r\n');
    }, 0);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener() {}
  send() {}
  close() {
    this.fire('close', {});
  }
  fire(type, arg) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: arg, message: 'fake' });
  }
}

/** WebSocket falso que falla: para probar el 502 de la ruta. */
class BrokenWebSocket {
  constructor() {
    this.listeners = new Map();
    setTimeout(() => this.fire('error', {}), 0);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener() {}
  send() {}
  close() {}
  fire(type, arg) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data: arg, message: 'boom' });
  }
}

async function startServer() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tts-'));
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

test('los ajustes de voz exponen defaults y sanitizan lo guardado', async () => {
  const { instance, base } = await startServer();
  const original = global.WebSocket;
  global.WebSocket = FakeWebSocket;
  try {
    const initial = await (await fetch(`${base}/api/tts/settings`)).json();
    assert.equal(initial.enabled, false);
    assert.equal(initial.voice, 'es-AR-ElenaNeural');
    assert.equal(initial.rate, '+0%');
    assert.equal(initial.pitch, '+0Hz');
    assert.equal(initial.announce.start, true);
    assert.equal(initial.announce.tools, true);
    assert.equal(initial.announce.end, true);
    assert.equal(initial.announce.summary, false);

    const put = await fetch(`${base}/api/tts/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, voice: '<script>', rate: '150%', pitch: '999Hz', announce: { summary: true } }),
    });
    const saved = await put.json();
    assert.equal(saved.enabled, true);
    assert.equal(saved.voice, 'es-AR-ElenaNeural');
    assert.equal(saved.rate, '+100%');
    assert.equal(saved.pitch, '+50Hz');
    assert.equal(saved.announce.summary, true);

    const reread = await (await fetch(`${base}/api/tts/settings`)).json();
    assert.equal(reread.enabled, true);
    assert.equal(reread.rate, '+100%');
    assert.equal(reread.pitch, '+50Hz');
    assert.equal(reread.announce.summary, true);
  } finally {
    global.WebSocket = original;
    await instance.close();
  }
});

test('la sintesis exige texto y entrega MP3', async () => {
  const { instance, base } = await startServer();
  const original = global.WebSocket;
  global.WebSocket = FakeWebSocket;
  try {
    const falta = await fetch(`${base}/api/tts`);
    assert.equal(falta.status, 400);

    const res = await fetch(`${base}/api/tts?texto=${encodeURIComponent('hola')}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'audio/mpeg');
    const body = Buffer.from(await res.arrayBuffer());
    assert.equal(body.toString('utf8'), FAKE_MP3);
  } finally {
    global.WebSocket = original;
    await instance.close();
  }
});

test('el catálogo de voces filtra por idioma (default español)', async () => {
  const { instance, base } = await startServer();
  const original = global.fetch;
  const voces = [
    { ShortName: 'es-AR-ElenaNeural', Locale: 'es-AR', Gender: 'Female' },
    { ShortName: 'es-MX-JorgeNeural', Locale: 'es-MX', Gender: 'Male' },
    { ShortName: 'en-US-AriaNeural', Locale: 'en-US', Gender: 'Female' },
    { ShortName: 'fr-FR-DeniseNeural', Locale: 'fr-FR', Gender: 'Female' },
  ];
  global.fetch = async (url, opts = {}) => {
    if (String(url).includes('voices/list')) return { ok: true, status: 200, json: async () => voces };
    return original(url, opts);
  };
  try {
    const todas = await (await fetch(`${base}/api/tts/voices`)).json();
    assert.deepEqual(todas.voices.map((v) => v.ShortName), ['es-AR-ElenaNeural', 'es-MX-JorgeNeural']);
    const francesas = await (await fetch(`${base}/api/tts/voices?filter=fr-`)).json();
    assert.deepEqual(francesas.voices.map((v) => v.ShortName), ['fr-FR-DeniseNeural']);
  } finally {
    global.fetch = original;
    await instance.close();
  }
});

test('un fallo del servicio de voz se ve como 502, no como crash', async () => {
  const { instance, base } = await startServer();
  const original = global.WebSocket;
  global.WebSocket = BrokenWebSocket;
  try {
    const res = await fetch(`${base}/api/tts?texto=${encodeURIComponent('hola')}`);
    assert.equal(res.status, 502);
    const data = await res.json();
    assert.match(data.error, /No pude sintetizar/);
  } finally {
    global.WebSocket = original;
    await instance.close();
  }
});
