// Generacion de imagenes: el mismo modelo del chat primero (chat con salida de
// imagen o endpoint /images/generations), imageGen como fallback. Todo contra un
// proveedor stub de node:http: no se llama a ningun servicio real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setHome, screenshotsDir } from '../../core/src/index.js';
import { generateImage } from '../src/lib/imagegen.js';

// 1x1 PNG real (magic bytes que `imageInfo` reconoce).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function stubProvider(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      calls.push({ url: req.url, body: body ? JSON.parse(body) : null });
      handler(req.url, body, res);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ calls, base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() });
    });
  });
}

function fakeCtx({ baseUrl, model = '', app = {}, providerId = 'stub' }) {
  return {
    app,
    effectiveModel: () => model,
    effectiveProviderId: () => providerId,
    providerSettings: () => ({ baseUrl, apiKey: 'k' }),
    apiKeyFor: () => 'k',
    resolveProvider: () => ({ config: {} }),
  };
}

const home = await mkdtemp(path.join(tmpdir(), 'tamnora-img-'));
setHome(home);

test('el modelo del chat con salida de imagen genera por chat', async () => {
  const stub = await stubProvider((url, _body, res) => {
    assert.equal(url, '/chat/completions');
    res.end(
      JSON.stringify({
        choices: [
          { message: { content: 'listo', images: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG.toString('base64')}` } }] } },
        ],
      })
    );
  });
  try {
    const out = await generateImage(fakeCtx({ baseUrl: stub.base, model: 'gemini-2.5-flash-image-preview' }), {
      prompt: 'un gato',
    });
    assert.match(out.name, /^gen-.*\.png$/);
    assert.equal(out.model, 'gemini-2.5-flash-image-preview');
    assert.equal(stub.calls.length, 1);
    assert.deepEqual(stub.calls[0].body.modalities, ['text', 'image']);
    const saved = await readFile(path.join(screenshotsDir(), out.name));
    assert.deepEqual(saved, PNG);
  } finally {
    stub.close();
  }
});

test('una familia tipo dall-e usa /images/generations con el modelo del chat', async () => {
  const stub = await stubProvider((url, _body, res) => {
    assert.equal(url, '/images/generations');
    res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }));
  });
  try {
    const out = await generateImage(fakeCtx({ baseUrl: stub.base, model: 'gpt-image-1' }), { prompt: 'un perro', size: '512x512' });
    assert.match(out.name, /\.png$/);
    assert.equal(stub.calls[0].body.model, 'gpt-image-1');
    assert.equal(stub.calls[0].body.size, '512x512');
  } finally {
    stub.close();
  }
});

test('sin capacidad en el modelo del chat cae al ajuste imageGen', async () => {
  const stub = await stubProvider((url, _body, res) => {
    assert.equal(url, '/images/generations');
    res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }));
  });
  try {
    const ctx = fakeCtx({
      baseUrl: stub.base,
      model: 'deepseek-chat',
      app: { imageGen: { model: 'dall-e-3' } },
    });
    const out = await generateImage(ctx, { prompt: 'una casa' });
    assert.match(out.name, /\.png$/);
    assert.equal(stub.calls[0].body.model, 'dall-e-3');
  } finally {
    stub.close();
  }
});

test('el modelo explicito de la tool manda y los errores se propagan', async () => {
  const stub = await stubProvider((url, _body, res) => {
    res.statusCode = 402;
    res.end(JSON.stringify({ error: { message: 'sin creditos' } }));
  });
  try {
    await assert.rejects(
      () => generateImage(fakeCtx({ baseUrl: stub.base, model: 'gemini-2.5-flash-image-preview' }), { prompt: 'x', model: 'dall-e-3' }),
      /402.*sin creditos/
    );
    assert.equal(stub.calls[0].url, '/images/generations');
  } finally {
    stub.close();
  }

  // Un chat sin parte de imagen no es un "si" silencioso.
  const stub2 = await stubProvider((url, _body, res) => {
    res.end(JSON.stringify({ choices: [{ message: { content: 'no puedo' } }] }));
  });
  try {
    await assert.rejects(
      () => generateImage(fakeCtx({ baseUrl: stub2.base, model: 'gemini-2.5-flash-image-preview' }), { prompt: 'x' }),
      /no devolvió una imagen/
    );
  } finally {
    stub2.close();
  }

  // La imagen generada vive en la casa, no en el workspace.
  const names = await readdir(screenshotsDir());
  assert.ok(names.every((n) => /^gen-/.test(n)), names.join(','));
});

test('un baseUrl con el endpoint completo pegado no arma rutas duplicadas', async () => {
  const stub = await stubProvider((url, _body, res) => {
    res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }));
  });
  try {
    // El usuario pego "https://.../v1/chat/completions" como baseUrl del proveedor.
    const out = await generateImage(fakeCtx({ baseUrl: `${stub.base}/chat/completions`, model: 'gpt-image-1' }), {
      prompt: 'un perro',
    });
    assert.match(out.name, /\.png$/);
    assert.equal(stub.calls[0].url, '/images/generations');
  } finally {
    stub.close();
  }
});

test('imageGen con modelo de salida de imagen genera por chat, no por endpoint', async () => {
  const stub = await stubProvider((url, _body, res) => {
    assert.equal(url, '/chat/completions');
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '', images: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG.toString('base64')}` } }] } }],
      })
    );
  });
  try {
    const ctx = fakeCtx({
      baseUrl: stub.base,
      model: 'deepseek-chat',
      app: { imageGen: { model: 'google/gemini-2.5-flash-image' } },
    });
    const out = await generateImage(ctx, { prompt: 'una casa' });
    assert.match(out.name, /\.png$/);
    assert.equal(stub.calls[0].body.model, 'google/gemini-2.5-flash-image');
    assert.deepEqual(stub.calls[0].body.modalities, ['text', 'image']);
  } finally {
    stub.close();
  }
});

test('sin ajuste imageGen, openrouter cae en su default por chat', async () => {
  const stub = await stubProvider((url, _body, res) => {
    assert.equal(url, '/chat/completions');
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '', images: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG.toString('base64')}` } }] } }],
      })
    );
  });
  try {
    const ctx = fakeCtx({ baseUrl: stub.base, model: 'deepseek-chat', providerId: 'openrouter' });
    const out = await generateImage(ctx, { prompt: 'un gato' });
    assert.match(out.name, /\.png$/);
    assert.equal(stub.calls[0].body.model, 'google/gemini-2.5-flash-image');
  } finally {
    stub.close();
  }
});

test('un error del proveedor muestra la URL intentada', async () => {
  const stub = await stubProvider((url, _body, res) => {
    res.statusCode = 404;
    res.end(JSON.stringify({ error: { message: 'Not Found' } }));
  });
  try {
    await assert.rejects(
      () => generateImage(fakeCtx({ baseUrl: stub.base, model: 'dall-e-3' }), { prompt: 'x' }),
      new RegExp(`404.*en http://127\\.0\\.0\\.1:${stub.base.split(':').pop()}/images/generations`)
    );
  } finally {
    stub.close();
  }
});
