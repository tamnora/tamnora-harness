import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveInRoot, toRel } from '../src/tools/paths.js';
import { evaluatePermission } from '../src/tools/permissions.js';
import { createTools, createToolRegistry } from '../src/tools/index.js';
import { fetchUrlTool } from '../src/tools/executors.js';

async function makeWorkspace() {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-ws-'));
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src', 'a.js'), 'const a = 1;\nconst b = 2;\n');
  await writeFile(path.join(root, 'README.md'), '# Hola\n');
  return root;
}

test('resolveInRoot confines paths to the workspace', async () => {
  const root = await makeWorkspace();
  assert.equal(toRel(root, resolveInRoot(root, 'src/a.js')), 'src/a.js');
  assert.throws(() => resolveInRoot(root, '../secret'), /fuera del workspace/);
  assert.throws(() => resolveInRoot(root, path.join(root, '..', 'x')), /fuera del workspace/);
});

test('evaluatePermission applies defaults and pattern maps', () => {
  assert.equal(evaluatePermission('read', {}, {}), 'allow');
  assert.equal(evaluatePermission('write', {}, {}), 'ask');
  assert.equal(
    evaluatePermission('bash', { command: 'git status' }, { bash: { 'git *': 'allow', '*': 'deny' } }),
    'allow'
  );
  assert.equal(
    evaluatePermission('bash', { command: 'rm -rf /' }, { bash: { 'git *': 'allow', '*': 'deny' } }),
    'deny'
  );
});

test('local tools read, write, list, glob, grep and edit', async () => {
  const root = await makeWorkspace();
  const reg = createToolRegistry({ root, permissions: { write: 'allow', edit: 'allow' } });

  assert.match(await reg.execute('read', { path: 'src/a.js' }), /const a = 1;/);
  assert.match(await reg.execute('list', { path: 'src' }), /a\.js/);
  assert.match(await reg.execute('glob', { pattern: '**/*.js' }), /src\/a\.js/);
  assert.match(await reg.execute('grep', { pattern: 'const b', include: '*.js' }), /src\/a\.js:2/);

  await reg.execute('write', { path: 'src/new.txt', content: 'nuevo' });
  assert.equal(await readFile(path.join(root, 'src', 'new.txt'), 'utf8'), 'nuevo');

  await reg.execute('edit', { path: 'src/a.js', oldString: 'const a = 1;', newString: 'const a = 42;' });
  assert.match(await readFile(path.join(root, 'src', 'a.js'), 'utf8'), /const a = 42;/);
});

test('edit refuses ambiguous replacements without replaceAll', async () => {
  const root = await makeWorkspace();
  await writeFile(path.join(root, 'dup.txt'), 'x\nx\n');
  const reg = createToolRegistry({ root, permissions: { edit: 'allow' } });
  assert.match(
    await reg.execute('edit', { path: 'dup.txt', oldString: 'x', newString: 'y' }),
    /aparece 2 veces/
  );
  assert.match(
    await reg.execute('edit', { path: 'dup.txt', oldString: 'x', newString: 'y', replaceAll: true }),
    /Editado/
  );
});

test('permission "ask" is denied by default and allowed with yes', async () => {
  const root = await makeWorkspace();
  const denied = createToolRegistry({ root });
  assert.match(await denied.execute('write', { path: 'z.txt', content: 'z' }), /Permiso denegado/);

  const allowed = createToolRegistry({ root, yes: true });
    assert.match(await allowed.execute('write', { path: 'z.txt', content: 'z' }), /Creado|Escrito/);
});

test('fetchUrlTool rejects invalid URLs and private hosts', async () => {
  const root = await makeWorkspace();
  assert.match(await fetchUrlTool(root, { url: 'not-a-url' }), /URL inválida/);
  assert.match(await fetchUrlTool(root, { url: 'ftp://example.com' }), /http\/https/);
  assert.match(await fetchUrlTool(root, { url: 'http://127.0.0.1:9/' }), /host bloqueado/);
  assert.match(await fetchUrlTool(root, { url: 'http://192.168.1.10/' }), /host bloqueado/);
  assert.match(await fetchUrlTool(root, { url: 'http://169.254.169.254/' }), /host bloqueado/);
});

test('createTools combines local and MCP tool routing', async () => {
  const root = await makeWorkspace();
  const mcp = {
    definitions: [{ type: 'function', function: { name: 'mcp__x__ping', parameters: {} } }],
    handles: (n) => n === 'mcp__x__ping',
    call: async () => 'pong',
  };
  const { definitions, execute } = createTools({ root, mcp });
  assert.ok(definitions.some((d) => d.function.name === 'mcp__x__ping'));
  assert.equal(await execute('mcp__x__ping', {}), 'pong');
  assert.match(await execute('nope', {}), /desconocida/);
});

test('bash runs inside the workspace root', async () => {
  const root = await makeWorkspace();
  const reg = createToolRegistry({ root, permissions: { bash: 'allow' } });
  const out = await reg.execute('bash', { command: 'echo hola' });
  assert.match(out, /hola/);
  assert.match(out, /\[exit 0\]/);
});
