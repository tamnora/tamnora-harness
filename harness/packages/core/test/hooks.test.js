import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizeHookModule, loadHooks } from '../src/hooks/index.js';

test('normalizeHookModule acepta objeto events, funcion y onEvent', () => {
  const byEvents = normalizeHookModule({ default: { name: 'a', events: { 'run.end': () => {} } } }, 'x');
  assert.equal(byEvents.id, 'a');
  assert.deepEqual(Object.keys(byEvents.events), ['run.end']);
  assert.ok(normalizeHookModule({ default: () => {} }, 'f').events['*']);
  assert.ok(normalizeHookModule({ default: { onEvent: () => {} } }, 'o').events['*']);
  assert.equal(normalizeHookModule({ default: {} }, 'n'), null);
});

test('loadHooks carga .tamnora/hooks/*.mjs e ignora lo roto', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'tamnora-hooks-'));
  await mkdir(path.join(cwd, '.tamnora', 'hooks'), { recursive: true });
  await writeFile(
    path.join(cwd, '.tamnora', 'hooks', 'demo.mjs'),
    "export default { name: 'demo', events: { 'run.end': () => {} } };\n"
  );
  await writeFile(path.join(cwd, '.tamnora', 'hooks', 'roto.mjs'), 'this is not valid javascript {{{\n');
  const hooks = await loadHooks(cwd, []);
  assert.equal(hooks.length, 1);
  assert.equal(hooks[0].id, 'demo');
  assert.deepEqual(Object.keys(hooks[0].events), ['run.end']);
});
