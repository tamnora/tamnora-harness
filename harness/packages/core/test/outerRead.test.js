// Lectura de proyectos vecinos (`read_outer`): la tool de lectura puede salir
// del workspace hacia la carpeta que lo contiene, pero solo con permiso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveReadable } from '../src/tools/paths.js';
import { createTools } from '../src/tools/index.js';

/** Casa con dos proyectos hermanos: `a` (el workspace) y `b` (el vecino). */
async function makeNeighbors() {
  const home = await mkdtemp(path.join(tmpdir(), 'tamnora-vecinos-'));
  const root = path.join(home, 'proyecto-a');
  const vecino = path.join(home, 'proyecto-b');
  await mkdir(path.join(root, 'src'), { recursive: true });
  await mkdir(path.join(vecino, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src', 'a.js'), 'const a = 1;\n');
  await writeFile(path.join(vecino, 'src', 'b.js'), 'const b = 2;\n');
  return { home, root, vecino };
}

test('resolveReadable: workspace, vecino y afuera', async () => {
  const { root, vecino } = await makeNeighbors();
  assert.equal(resolveReadable(root, 'src/a.js'), path.join(root, 'src', 'a.js'));
  // Sin `outer` se comporta como `resolveInRoot`.
  assert.throws(() => resolveReadable(root, '../proyecto-b/src/b.js'), /fuera del workspace/);
  // Con `outer` el hermano se resuelve...
  assert.equal(resolveReadable(root, '../proyecto-b/src/b.js', path.dirname(root)), path.join(vecino, 'src', 'b.js'));
  // ...pero nada mas alla de la carpeta contenedora.
  assert.throws(() => resolveReadable(root, '../../afuera.txt', path.dirname(root)), /fuera del workspace/);
  assert.throws(() => resolveReadable(root, path.join(vecino, '..', '..', 'x'), path.dirname(root)), /fuera del workspace/);
});

test('read de un vecino pide permiso (read_outer) y lo ejecuta si se aprueba', async () => {
  const { root, vecino } = await makeNeighbors();
  const pedidos = [];
  const local = createTools({
    root,
    outerRoot: path.dirname(root),
    enabled: ['read'],
    onAsk: async (name, args) => {
      pedidos.push({ name, args });
      return true;
    },
  });

  const out = await local.execute('read', { path: '../proyecto-b/src/b.js' });

  assert.equal(pedidos.length, 1, 'el vecino se pregunta una vez');
  assert.equal(pedidos[0].name, 'read_outer');
  assert.equal(pedidos[0].args.path, path.join(vecino, 'src', 'b.js'));
  assert.equal(pedidos[0].args.tool, 'read');
  assert.match(out, /const b = 2;/);
});

test('read de un vecino denegado no lee el archivo', async () => {
  const { root } = await makeNeighbors();
  const local = createTools({
    root,
    outerRoot: path.dirname(root),
    enabled: ['read'],
    onAsk: async () => false,
  });

  const out = await local.execute('read', { path: '../proyecto-b/src/b.js' });
  assert.match(out, /Permiso denegado/);
  assert.doesNotMatch(out, /const b = 2;/);
});

test('read_outer: allow no pregunta y deny ni siquiera consulta', async () => {
  const { root } = await makeNeighbors();
  let preguntas = 0;
  const onAsk = async () => {
    preguntas += 1;
    return true;
  };

  const permitido = createTools({
    root,
    outerRoot: path.dirname(root),
    enabled: ['read'],
    permissions: { read_outer: 'allow' },
    onAsk,
  });
  assert.match(await permitido.execute('read', { path: '../proyecto-b/src/b.js' }), /const b = 2;/);

  const bloqueado = createTools({
    root,
    outerRoot: path.dirname(root),
    enabled: ['read'],
    permissions: { read_outer: 'deny' },
    onAsk,
  });
  assert.match(await bloqueado.execute('read', { path: '../proyecto-b/src/b.js' }), /Permiso denegado/);

  assert.equal(preguntas, 0, 'con la politica definida no hay nada que preguntar');
});

test('el vecino se puede listar y buscar, pero no escribir', async () => {
  const { root } = await makeNeighbors();
  const local = createTools({
    root,
    outerRoot: path.dirname(root),
    enabled: ['list', 'glob', 'grep', 'write'],
    permissions: { read_outer: 'allow', write: 'allow' },
  });

  assert.match(await local.execute('list', { path: '../proyecto-b/src' }), /b\.js/);
  assert.match(await local.execute('glob', { pattern: '**/*.js', path: '../proyecto-b' }), /b\.js/);
  assert.match(await local.execute('grep', { pattern: 'const b', path: '../proyecto-b' }), /const b = 2;/);
  // Escribir sigue confinado al workspace, aunque el permiso de lectura este dado.
  await assert.rejects(local.execute('write', { path: '../proyecto-b/src/b.js', content: 'x' }), /fuera del workspace/);
});

test('sin outerRoot el vecino sigue estando fuera del workspace', async () => {
  const { root } = await makeNeighbors();
  const local = createTools({ root, enabled: ['read'] });
  await assert.rejects(local.execute('read', { path: '../proyecto-b/src/b.js' }), /fuera del workspace/);
});

test('un archivo del workspace no dispara read_outer', async () => {
  const { root } = await makeNeighbors();
  let preguntas = 0;
  const local = createTools({
    root,
    outerRoot: path.dirname(root),
    enabled: ['read'],
    onAsk: async () => {
      preguntas += 1;
      return true;
    },
  });
  assert.match(await local.execute('read', { path: 'src/a.js' }), /const a = 1;/);
  assert.equal(preguntas, 0);
});
