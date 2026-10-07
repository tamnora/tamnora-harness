import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTamnoraServer } from '../src/index.js';
import { setHome } from '../../core/src/index.js';
import { resolveTranscribe } from '../src/routes/transcribe.js';

/** Intercepta las llamadas de transcripción (proveedor y Google). */
function installTranscribeMock({ text = 'hola mundo', status = 200, error = 'audio inválido', googleText = 'hola google' } = {}) {
  const original = global.fetch;
  const calls = [];
  const googleCalls = [];
  global.fetch = async (url, opts = {}) => {
    const target = String(url);
    if (target.includes('/speech-api/v2/recognize')) {
      googleCalls.push({ url: target });
      const body = `${JSON.stringify({ result: [] })}\n${JSON.stringify({
        result: [{ alternative: [{ transcript: googleText }], final: true }],
      })}\n`;
      return { ok: status === 200, status, text: async () => body, json: async () => ({}) };
    }
    if (target.includes('/audio/transcriptions')) {
      const file = opts.body?.get?.('file');
      calls.push({
        url: target,
        model: opts.body?.get?.('model'),
        filename: file?.name,
        type: file?.type,
        language: opts.body?.get?.('language'),
      });
      return {
        ok: status === 200,
        status,
        json: async () => ({ text }),
        text: async () => JSON.stringify({ error: { message: error } }),
      };
    }
    return original(url, opts);
  };
  return { calls, googleCalls, restore: () => { global.fetch = original; } };
}

async function startServer() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-tr-'));
  setHome(cwd);
  const instance = await createTamnoraServer({
    cwd,
    dbPath: path.join(cwd, 'tamnora.db'),
    loadMcp: false,
  });
  const info = await instance.listen({ port: 0 });
  return { instance, base: info.url };
}

const dataUrl = (bytes) => `data:audio/webm;base64,${Buffer.from(bytes).toString('base64')}`;

test('resolveTranscribe prioriza own -> Telegram -> activo', () => {
  assert.deepEqual(resolveTranscribe({}), { provider: undefined, model: undefined });
  const fromTelegram = resolveTranscribe({ telegram: { transcribeProvider: 'groq', transcribeModel: 'whisper-large-v3-turbo' } });
  assert.equal(fromTelegram.provider, 'groq');
  assert.equal(fromTelegram.model, 'whisper-large-v3-turbo');
  const own = resolveTranscribe(
    { transcribe: { provider: 'openai', model: 'whisper-1' }, telegram: { transcribeProvider: 'groq' } },
    { provider: 'mistral' }
  );
  assert.equal(own.provider, 'mistral');
  assert.equal(own.model, 'whisper-1');
});

test('el dictado guarda su proveedor/modelo y lo usa', async () => {
  const { instance, base } = await startServer();
  const mock = installTranscribeMock({ text: 'dale' });
  try {
    const put = await fetch(`${base}/api/transcribe/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'browser', language: 'es-MX', provider: 'groq', model: 'whisper-large-v3-turbo' }),
    });
    assert.equal(put.status, 200);
    const saved = await put.json();
    assert.equal(saved.mode, 'browser');
    assert.equal(saved.language, 'es-MX');

    // El modo browser no afecta la transcripcion por server: usa el provider.
    const res = await fetch(`${base}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio: dataUrl('x') }),
    });
    assert.equal(res.status, 200);
    assert.match(mock.calls[0].url, /groq\.com/);
    assert.equal(mock.calls[0].model, 'whisper-large-v3-turbo');
  } finally {
    mock.restore();
    await instance.close();
  }
});

test('POST /api/transcribe devuelve el texto del proveedor', async () => {
  const { instance, base } = await startServer();
  const mock = installTranscribeMock({ text: 'prendé las luces' });
  try {
    const res = await fetch(`${base}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio: dataUrl('fake-audio') }),
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).text, 'prendé las luces');
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0].model, 'whisper-1');
  } finally {
    mock.restore();
    await instance.close();
  }
});

test('acepta data URLs con parámetros de tipo (codecs)', async () => {
  const { instance, base } = await startServer();
  const mock = installTranscribeMock({ text: 'ok' });
  try {
    const audio = `data:audio/webm;codecs=opus;base64,${Buffer.from('x').toString('base64')}`;
    const res = await fetch(`${base}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio }),
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).text, 'ok');
  } finally {
    mock.restore();
    await instance.close();
  }
});

test('el WAV del dictado se manda con nombre y tipo correctos', async () => {
  const { instance, base } = await startServer();
  const mock = installTranscribeMock({ text: 'ok' });
  try {
    const audio = `data:audio/wav;base64,${Buffer.from('RIFF....').toString('base64')}`;
    const res = await fetch(`${base}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio }),
    });
    assert.equal(res.status, 200);
    assert.equal(mock.calls[0].filename, 'audio.wav');
    assert.equal(mock.calls[0].type, 'audio/wav');
    // El idioma configurado se manda como ISO-639-1 (es-AR -> es).
    assert.equal(mock.calls[0].language, 'es');
  } finally {
    mock.restore();
    await instance.close();
  }
});

test('el motor google transcribe en el servidor sin API key', async () => {
  const { instance, base } = await startServer();
  const mock = installTranscribeMock({ googleText: 'prendé la luz' });
  try {
    await fetch(`${base}/api/transcribe/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'google', language: 'es-AR' }),
    });
    const res = await fetch(`${base}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio: `data:audio/wav;base64,${Buffer.from('RIFF....WAVEfmt ').toString('base64')}` }),
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).text, 'prendé la luz');
    assert.match(mock.googleCalls[0].url, /speech-api\/v2\/recognize/);
    assert.match(mock.googleCalls[0].url, /lang=es-AR/);
    // No tocó al proveedor con API key.
    assert.equal(mock.calls.length, 0);
  } finally {
    mock.restore();
    await instance.close();
  }
});

test('POST /api/transcribe rechaza un cuerpo sin audio', async () => {
  const { instance, base } = await startServer();
  try {
    const res = await fetch(`${base}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 400);
  } finally {
    await instance.close();
  }
});

test('POST /api/transcribe expone el fallo del proveedor como 502', async () => {
  const { instance, base } = await startServer();
  const mock = installTranscribeMock({ status: 400, error: 'invalid file format' });
  try {
    const res = await fetch(`${base}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio: dataUrl('x') }),
    });
    assert.equal(res.status, 502);
    // El mensaje del proveedor viaja en la respuesta, no un genérico.
    assert.match((await res.json()).error, /invalid file format/);
  } finally {
    mock.restore();
    await instance.close();
  }
});
