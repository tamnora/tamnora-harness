import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Store } from '../src/storage/sqlite.js';
import { composeProviderSettings } from '../src/config/providers.js';
import { toOllamaMessages } from '../src/providers/ollama.js';
import { providerFetch, normalizeModel, apiRoot, joinUrl } from '../src/providers/utils.js';
import { openaiCompatibleProvider } from '../src/providers/openaiCompatible.js';
import { listProviderModels } from '../src/providers/index.js';
import { applyPromptCache } from '../src/providers/cache.js';
import { isRetryableError } from '../src/providers/resilience.js';

test('normalizeModel reads the context window across provider shapes', () => {
  assert.equal(normalizeModel({ id: 'a', context_window: 1048576 }).context, 1048576);
  assert.equal(normalizeModel({ id: 'b', context_length: 128000 }).context, 128000);
  assert.equal(normalizeModel({ id: 'c', max_context_length: 64000 }).context, 64000);
  assert.equal(normalizeModel({ id: 'd' }).context, null);
});

test('apiRoot recorta el sufijo de endpoint pegado como baseUrl', () => {
  assert.equal(apiRoot('https://openrouter.ai/api/v1/chat/completions'), 'https://openrouter.ai/api/v1');
  assert.equal(apiRoot('https://x/v1/images/generations/'), 'https://x/v1');
  assert.equal(apiRoot('https://x/v1/audio/speech'), 'https://x/v1');
  assert.equal(apiRoot('https://x/v1/audio/transcriptions'), 'https://x/v1');
  assert.equal(apiRoot('https://x/v1'), 'https://x/v1');
  assert.equal(apiRoot(''), '');
  assert.equal(joinUrl('https://x/v1/chat/completions', '/images/generations'), 'https://x/v1/images/generations');
});

test('listProviderModels suma la lista manual al catalogo del API y cae a ella si falla', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/models') {
      res.end(JSON.stringify({ data: [{ id: 'api-1' }, { id: 'shared' }] }));
      return;
    }
    res.statusCode = 500;
    res.end('nope');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // La lista manual ("modelos") completa al catalogo, sin duplicar ids.
    const ok = await listProviderModels({
      providerId: 'stubprov',
      customProviders: [{ id: 'stubprov', label: 'Stub', baseUrl: base, models: ['shared', 'manual-1'] }],
    });
    assert.deepEqual(ok.map((m) => m.id).sort(), ['api-1', 'manual-1', 'shared']);

    // Si el API no lista (500), la lista manual es el catalogo entero.
    const fallback = await listProviderModels({
      providerId: 'broken',
      customProviders: [{ id: 'broken', label: 'Broken', baseUrl: `${base}/broken`, models: ['m1', 'm2'] }],
    });
    assert.deepEqual(fallback.map((m) => m.id), ['m1', 'm2']);

    // Sin lista manual, un API caido sigue siendo un error visible.
    await assert.rejects(
      () =>
        listProviderModels({
          providerId: 'broken2',
          customProviders: [{ id: 'broken2', label: 'Broken2', baseUrl: `${base}/broken2`, models: [] }],
        }),
      /No se pudo listar modelos/
    );
  } finally {
    server.close();
  }
});

test('Store persists providers and settings', () => {
  const store = new Store(':memory:');
  try {
    assert.deepEqual(store.listProviders(), []);

    store.saveProvider({
      id: 'deepseek',
      label: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-123',
      models: ['deepseek-chat'],
    });
    const saved = store.getProvider('deepseek');
    assert.equal(saved.label, 'DeepSeek');
    assert.deepEqual(saved.models, ['deepseek-chat']);
    assert.equal(saved.custom, false);

    store.saveProvider({ id: 'deepseek', models: ['deepseek-reasoner'], custom: true });
    assert.deepEqual(store.getProvider('deepseek').models, ['deepseek-reasoner']);
    assert.equal(store.listProviders().length, 1);

    store.setSetting('activeProvider', 'deepseek');
    store.setSetting('activeModel', 'deepseek-chat');
    assert.equal(store.getSetting('activeProvider'), 'deepseek');
    assert.deepEqual(store.allSettings(), { activeProvider: 'deepseek', activeModel: 'deepseek-chat' });

    store.deleteProvider('deepseek');
    assert.equal(store.getProvider('deepseek'), null);
  } finally {
    store.close();
  }
});

test('toOllamaMessages converts OpenAI image parts to images array', () => {
  const out = toOllamaMessages([
    { role: 'system', content: 'sys' },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'mirá esto' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      ],
    },
  ]);
  assert.equal(out[0].content, 'sys');
  assert.equal(out[1].content, 'mirá esto');
  assert.deepEqual(out[1].images, ['AAAA']);
  assert.equal(out[1].image_url, undefined);
});

test('composeProviderSettings merges stored over config', () => {
  const config = { apiKey: 'env:OPENROUTER_API_KEY', baseUrl: 'https://base', providerModels: { groq: ['x'] } };

  const fromStore = composeProviderSettings({
    providerId: 'deepseek',
    stored: { apiKey: 'sk-9', baseUrl: 'https://ds', models: ['a', 'b'] },
    config,
  });
  assert.equal(fromStore.apiKey, 'sk-9');
  assert.equal(fromStore.baseUrl, 'https://ds');
  assert.deepEqual(fromStore.providerModels, { deepseek: ['a', 'b'] });

  const fallback = composeProviderSettings({ providerId: 'groq', stored: {}, config });
  assert.equal(fallback.apiKey, 'env:OPENROUTER_API_KEY');
  assert.equal(fallback.baseUrl, 'https://base');
  assert.deepEqual(fallback.providerModels, { groq: ['x'] });

  const custom = composeProviderSettings({
    providerId: 'my-gw',
    stored: { custom: true, label: 'Mi Gateway', baseUrl: 'https://gw', models: ['m1'] },
    config,
  });
  assert.deepEqual(custom.customProviders, [{ id: 'my-gw', label: 'Mi Gateway', baseUrl: 'https://gw', models: ['m1'] }]);
});

test('providerFetch turns network failures into a readable, retryable error', async () => {
  const original = globalThis.fetch;
  const cause = Object.assign(new Error('connect ECONNREFUSED 127.9.9.9:443'), { code: 'ECONNREFUSED' });
  globalThis.fetch = async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause });
  };
  try {
    await assert.rejects(providerFetch('https://openrouter.ai/api/v1/models'), (err) => {
      assert.match(err.message, /No se pudo conectar con openrouter\.ai/);
      assert.equal(err.code, 'ECONNREFUSED');
      assert.equal(isRetryableError(err), true);
      return true;
    });
  } finally {
    globalThis.fetch = original;
  }
});

test('openaiCompatible manda max_tokens y respeta maxTokensField', async () => {
  const bodies = [];
  const original = globalThis.fetch;
  const sse = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n';
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const cfg = { baseUrl: 'https://x/v1', apiKey: 'k' };
  const user = [{ role: 'user', content: 'u' }];
  try {
    await openaiCompatibleProvider.streamChat(cfg, { model: 'm', messages: user, maxOutputTokens: 100 });
    const openai = { ...openaiCompatibleProvider, maxTokensField: 'max_completion_tokens' };
    await openai.streamChat(cfg, { model: 'm', messages: user, maxOutputTokens: 200 });
    await openaiCompatibleProvider.streamChat(cfg, { model: 'm', messages: user });
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(bodies[0].max_tokens, 100);
  assert.equal(bodies[0].max_completion_tokens, undefined);
  assert.equal(bodies[1].max_completion_tokens, 200);
  assert.equal(bodies[2].max_tokens, undefined);
});

test('openaiCompatible pide usage en streaming y cae si el server no lo soporta', async () => {
  const bodies = [];
  const original = globalThis.fetch;
  const sse = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n';
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.stream_options) {
      return new Response(
        JSON.stringify({ error: { message: 'Unrecognized request argument supplied: stream_options' } }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const cfg = { baseUrl: 'https://x/v1', apiKey: 'k' };
  try {
    const res = await openaiCompatibleProvider.streamChat(cfg, {
      model: 'm',
      messages: [{ role: 'user', content: 'u' }],
    });
    assert.equal(res.content, 'hi');
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(bodies[0].stream_options, { include_usage: true });
  assert.equal(bodies[1].stream_options, undefined);
});

test('applyPromptCache: anthropic marca el system, openai agrega la clave', () => {
  const anthropic = { messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'u' }] };
  applyPromptCache(anthropic, { mode: 'anthropic' });
  assert.deepEqual(anthropic.messages[0].content, [
    { type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } },
  ]);
  assert.equal(anthropic.messages[1].content, 'u');

  const openai = { messages: [{ role: 'system', content: 'sys' }], tools: [] };
  applyPromptCache(openai, { mode: 'openai' });
  assert.equal(typeof openai.prompt_cache_key, 'string');
  assert.equal(openai.prompt_cache_key.length, 32);

  const none = { messages: [{ role: 'system', content: 'sys' }] };
  applyPromptCache(none, { mode: 'none' });
  assert.equal(none.messages[0].content, 'sys');
  assert.equal(none.prompt_cache_key, undefined);
});

test('openaiCompatible aplica prompt caching solo si está activado', async () => {
  const bodies = [];
  const original = globalThis.fetch;
  const sse = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n';
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const cfg = { baseUrl: 'https://x/v1', apiKey: 'k' };
  const user = [{ role: 'user', content: 'u' }];
  const openai = { ...openaiCompatibleProvider, caching: 'openai' };
  try {
    await openai.streamChat(cfg, { model: 'm', messages: user, promptCaching: true });
    await openai.streamChat(cfg, { model: 'm', messages: user, promptCaching: false });
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(typeof bodies[0].prompt_cache_key, 'string');
  assert.equal(bodies[1].prompt_cache_key, undefined);
});
