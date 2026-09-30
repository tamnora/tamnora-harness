import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig, loadInstructions, DEFAULT_CONFIG } from '../src/config/index.js';
import { resolveProviderRuntime, getProvider } from '../src/providers/index.js';

test('loadConfig returns defaults when tamnora.json is absent', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-'));
  const config = await loadConfig(dir);
  assert.equal(config.provider, DEFAULT_CONFIG.provider);
  assert.equal(config.maxRounds, DEFAULT_CONFIG.maxRounds);
});

test('loadConfig merges tamnora.json and loadInstructions reads AGENTS.md', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-'));
  await writeFile(path.join(dir, 'tamnora.json'), JSON.stringify({ model: 'x', maxRounds: 3 }));
  await writeFile(path.join(dir, 'AGENTS.md'), '# Instrucciones\nHacé esto.');
  const config = await loadConfig(dir);
  assert.equal(config.model, 'x');
  assert.equal(config.maxRounds, 3);
  const instructions = await loadInstructions(dir, config.instructions);
  assert.match(instructions, /Instrucciones/);
});

test('provider presets resolve their base URL', () => {
  assert.equal(getProvider('deepseek').defaultBaseUrl, 'https://api.deepseek.com/v1');
  const { provider, config } = resolveProviderRuntime({ providerId: 'deepseek', apiKey: 'k' });
  assert.equal(provider.id, 'deepseek');
  assert.equal(config.baseUrl, 'https://api.deepseek.com/v1');
  assert.equal(config.apiKey, 'k');
});
