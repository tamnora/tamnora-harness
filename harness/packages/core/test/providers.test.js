import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/storage/sqlite.js';
import { composeProviderSettings } from '../src/config/providers.js';
import { toOllamaMessages } from '../src/providers/ollama.js';
import { providerFetch, normalizeModel } from '../src/providers/utils.js';
import { isRetryableError } from '../src/providers/resilience.js';

test('normalizeModel reads the context window across provider shapes', () => {
  assert.equal(normalizeModel({ id: 'a', context_window: 1048576 }).context, 1048576);
  assert.equal(normalizeModel({ id: 'b', context_length: 128000 }).context, 128000);
  assert.equal(normalizeModel({ id: 'c', max_context_length: 64000 }).context, 64000);
  assert.equal(normalizeModel({ id: 'd' }).context, null);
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
