import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizePlugin, loadPlugins, DEFAULT_PLUGIN_PATTERNS } from '../src/plugins/index.js';

test('normalizePlugin filtra tools invalidas', () => {
  const plugin = normalizePlugin({ default: { name: 'demo', tools: [{ name: 'x', handler: () => {} }, { name: 'bad' }] } }, 'z');
  assert.equal(plugin.id, 'demo');
  assert.equal(plugin.tools.length, 1);
  assert.equal(normalizePlugin({ default: {} }, 'n'), null);
});

test('loadPlugins exige un patron explicito (no ejecuta por presencia)', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-plugins-'));
  await mkdir(path.join(cwd, '.tamnora', 'plugins'), { recursive: true });
  await writeFile(
    path.join(cwd, '.tamnora', 'plugins', 'demo.mjs'),
    "export default { name: 'demo', tools: [{ name: 'saludar', handler: () => 'hi' }] };\n"
  );
  assert.deepEqual(await loadPlugins(cwd, []), []);

  const plugins = await loadPlugins(cwd, DEFAULT_PLUGIN_PATTERNS);
  assert.equal(plugins.length, 1);
  assert.equal(plugins[0].tools[0].name, 'saludar');
});
