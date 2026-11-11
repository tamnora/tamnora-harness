// Motor de voz: el proveedor del chat si el modelo habla (POST /audio/speech),
// Edge como fallback. Contra un proveedor stub: no se llama a ningun servicio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ttsModelFor, sintetizarVoz } from '../src/lib/ttsEngine.js';

function fakeCtx({ model = '', app = {}, base = '' } = {}) {
  return {
    app,
    effectiveModel: () => model,
    effectiveProviderId: () => 'stub',
    providerSettings: () => ({ baseUrl: base, apiKey: 'k' }),
    apiKeyFor: () => 'k',
    resolveProvider: () => ({ config: {} }),
  };
}

test('ttsModelFor: ajuste propio -> modelo del chat si habla -> null (Edge)', () => {
  assert.equal(ttsModelFor(fakeCtx({ model: 'deepseek-chat', app: { tts: { model: 'tts-1' } } })), 'tts-1');
  assert.equal(ttsModelFor(fakeCtx({ model: 'gpt-4o-mini-tts' })), 'gpt-4o-mini-tts');
  assert.equal(ttsModelFor(fakeCtx({ model: 'deepseek-chat' })), null);
});

test('sintetizarVoz usa /audio/speech y reintenta con la voz default del proveedor', async () => {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const parsed = JSON.parse(body);
      calls.push(parsed);
      if (parsed.voice !== 'alloy') {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: { message: 'voz desconocida' } }));
        return;
      }
      res.end(Buffer.from('MP3'));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const mp3 = await sintetizarVoz(fakeCtx({ base, model: 'gpt-4o-mini-tts' }), 'hola', {
      voice: 'es-AR-ElenaNeural',
      rate: '+10%',
    });
    assert.equal(mp3.toString(), 'MP3');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].voice, 'es-AR-ElenaNeural');
    assert.equal(calls[1].voice, 'alloy');
    assert.equal(calls[0].speed, 1.1);
    assert.equal(calls[0].input, 'hola');
    assert.equal(calls[0].model, 'gpt-4o-mini-tts');
  } finally {
    server.close();
  }
});
