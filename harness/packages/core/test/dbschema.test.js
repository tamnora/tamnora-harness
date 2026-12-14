import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  schemaJsonPath,
  schemaMarkdownPath,
  schemaRoot,
  emptySchema,
  normalizeSchema,
  readSchema,
  writeSchema,
  upsertTable,
  removeTable,
  setColumn,
  dropColumn,
  setRelation,
  relationLabel,
  tableGroup,
  renderSchemaMarkdown,
  schemaPrompt,
  parseColumnRef,
} from '../src/dbschema/index.js';

async function workspace() {
  return mkdtemp(path.join(tmpdir(), 'tamnora-dbschema-'));
}

function baseSchema() {
  const schema = emptySchema();
  upsertTable(schema, {
    name: 'usuarios',
    comment: 'cuentas del sistema',
    columns: [
      { name: 'id', type: 'INT', pk: true },
      { name: 'email', type: 'VARCHAR(255)', unique: true },
    ],
  });
  upsertTable(schema, {
    name: 'pedidos',
    columns: [
      { name: 'id', type: 'INT', pk: true },
      { name: 'usuario_id', type: 'INT' },
    ],
  });
  setRelation(schema, { from: 'pedidos.usuario_id', to: 'usuarios.id' });
  return schema;
}

test('upsertTable crea la tabla con ids del diseñador y pk implica nn', () => {
  const schema = emptySchema();
  const result = upsertTable(schema, { name: 'usuarios', columns: [{ name: 'id', type: 'INT', pk: true }] });
  assert.equal(result.created, true);
  assert.equal(schema.tables.length, 1);
  const table = schema.tables[0];
  assert.match(table.id, /^t_\d+$/);
  assert.match(table.columns[0].id, /^c_\d+$/);
  assert.equal(table.columns[0].pk, true);
  assert.equal(table.columns[0].nn, true);
  assert.equal(table.x, 0);
  assert.equal(table.columns[0].fk, null);
  assert.ok(schema.nextTableId >= 2);
});

test('upsertTable actualiza sin duplicar y no borra columnas ausentes', () => {
  const schema = emptySchema();
  upsertTable(schema, {
    name: 'usuarios',
    columns: [
      { name: 'id', type: 'INT', pk: true },
      { name: 'email', type: 'VARCHAR(100)' },
    ],
  });
  const result = upsertTable(schema, {
    name: 'usuarios',
    comment: 'cuentas',
    columns: [
      { name: 'email', type: 'VARCHAR(255)', unique: true },
      { name: 'activo', type: 'BOOLEAN', nn: true },
    ],
  });
  assert.equal(schema.tables.length, 1);
  assert.equal(result.created, false);
  assert.deepEqual(result.updated, ['email']);
  assert.deepEqual(result.added, ['activo']);
  const table = schema.tables[0];
  assert.equal(table.columns.length, 3);
  assert.equal(table.columns.find((c) => c.name === 'email').type, 'VARCHAR(255)');
  assert.equal(table.comment, 'cuentas');
});

test('setColumn y dropColumn agregan, cambian y borran', () => {
  const schema = emptySchema();
  upsertTable(schema, { name: 'usuarios', columns: [{ name: 'id', type: 'INT', pk: true }] });
  const added = setColumn(schema, { table: 'usuarios', column: 'nombre', type: 'VARCHAR(80)', nn: true });
  assert.equal(added.created, true);
  const updated = setColumn(schema, { table: 'usuarios', column: 'nombre', unique: true });
  assert.equal(updated.created, false);
  const column = schema.tables[0].columns.find((c) => c.name === 'nombre');
  assert.equal(column.nn, true);
  assert.equal(column.unique, true);
  assert.deepEqual(dropColumn(schema, { table: 'usuarios', column: 'nombre' }), {
    table: 'usuarios',
    column: 'nombre',
  });
  assert.equal(schema.tables[0].columns.length, 1);
});

test('setRelation guarda la FK con ids y la describe por nombre', () => {
  const schema = baseSchema();
  const pedidos = schema.tables.find((t) => t.name === 'pedidos');
  const usuarios = schema.tables.find((t) => t.name === 'usuarios');
  const column = pedidos.columns.find((c) => c.name === 'usuario_id');
  assert.deepEqual(column.fk, {
    tableId: usuarios.id,
    columnId: usuarios.columns.find((c) => c.name === 'id').id,
  });
  assert.equal(column.nn, true);
  assert.equal(relationLabel(schema, column), 'usuarios.id');
  assert.equal(relationLabel(schema, pedidos.columns.find((c) => c.name === 'id')), '');
});

test('removeTable y dropColumn limpian las FK que quedan apuntando al aire', () => {
  const schema = baseSchema();
  removeTable(schema, 'usuarios');
  assert.equal(schema.tables.length, 1);
  assert.equal(schema.tables[0].columns.every((c) => c.fk === null), true);

  const withRelation = baseSchema();
  dropColumn(withRelation, { table: 'usuarios', column: 'id' });
  const column = withRelation.tables.find((t) => t.name === 'pedidos').columns.find((c) => c.name === 'usuario_id');
  assert.equal(column.fk, null);
});

test('nombres y referencias invalidas se rechazan con un mensaje claro', () => {
  const schema = emptySchema();
  assert.throws(() => upsertTable(schema, { name: 'tabla con espacios' }), /Nombre de tabla inválido/);
  assert.throws(() => upsertTable(schema, { name: '' }), /Nombre de tabla inválido/);
  assert.throws(() => upsertTable(schema, { name: 'ok', columns: [{ name: 'col', type: '' }] }), /Falta el tipo/);
  assert.throws(() => setColumn(schema, { table: 'nope', column: 'x', type: 'INT' }), /No hay una tabla "nope"/);
  assert.throws(() => removeTable(schema, 'nope'), /No hay una tabla "nope"/);
  assert.throws(() => setRelation(schema, { from: 'sinpunto', to: 'usuarios.id' }), /Referencia inválida/);
  assert.throws(
    () => setRelation(baseSchema(), { from: 'usuarios.id', to: 'usuarios.id' }),
    /no puede referenciarse a sí misma/
  );
  assert.deepEqual(parseColumnRef(' pedidos.usuario_id '), { table: 'pedidos', column: 'usuario_id' });
});

test('writeSchema guarda el JSON y reescribe el markdown derivado', async () => {
  const cwd = await workspace();
  const schema = baseSchema();
  const saved = await writeSchema(cwd, schema);
  assert.match(saved.updatedAt, /^\d{4}-\d{2}-\d{2}T/);

  const json = JSON.parse(await readFile(schemaJsonPath(cwd), 'utf8'));
  assert.equal(json.tables.length, 2);
  // Mismo formato que el diseñador visual: la FK vive en la columna.
  const pedidos = json.tables.find((t) => t.name === 'pedidos');
  const fk = pedidos.columns.find((c) => c.name === 'usuario_id').fk;
  assert.ok(fk.tableId.startsWith('t_'));
  assert.ok(fk.columnId.startsWith('c_'));

  const markdown = await readFile(schemaMarkdownPath(cwd), 'utf8');
  assert.match(markdown, /# Esquema de la base/);
  assert.match(markdown, /### usuarios — cuentas del sistema/);
  assert.match(markdown, /`id` INT · PK/);
  assert.match(markdown, /`usuario_id` INT · NN · FK → usuarios\.id/);
  assert.match(markdown, /## Relaciones/);
  assert.match(markdown, /`pedidos\.usuario_id` → `usuarios\.id`/);

  const reread = readSchema(cwd);
  assert.equal(reread.tables.length, 2);
  assert.equal(reread.tables[0].columns.length, 2);
  assert.equal(path.basename(schemaRoot(cwd)), 'db-schema');
});

test('readSchema devuelve null sin archivo o con JSON roto', async () => {
  const cwd = await workspace();
  assert.equal(readSchema(cwd), null);
  await mkdir(schemaRoot(cwd), { recursive: true });
  await writeFile(schemaJsonPath(cwd), '{ roto', 'utf8');
  assert.equal(readSchema(cwd), null);
});

test('normalizeSchema descarta nombres invalidos y deduplica ids', () => {
  const schema = normalizeSchema({
    engine: 'mariadb',
    tables: [
      { id: 't_1', name: 'ok', columns: [{ id: 'c_1', name: 'id', type: 'INT', pk: true }, { name: 'mal nombre', type: 'INT' }] },
      { id: 't_1', name: 'otra', columns: [{ id: 'c_1', name: 'ref', type: 'INT' }] },
      { id: 't_3', name: 'mal nombre', columns: [] },
    ],
  });
  assert.equal(schema.engine, 'mariadb');
  assert.equal(schema.tables.length, 2);
  assert.equal(schema.tables[0].columns.length, 1);
  assert.notEqual(schema.tables[0].id, schema.tables[1].id);
  assert.notEqual(schema.tables[0].columns[0].id, schema.tables[1].columns[0].id);
});

test('tableGroup agrupa por prefijo largo y renderSchemaMarkdown respeta el orden', () => {
  assert.equal(tableGroup('crm_clientes'), 'crm');
  assert.equal(tableGroup('ab_x'), '');
  assert.equal(tableGroup('usuarios'), '');
  const schema = emptySchema();
  upsertTable(schema, { name: 'usuarios' });
  upsertTable(schema, { name: 'crm_clientes' });
  const markdown = renderSchemaMarkdown(schema);
  assert.ok(markdown.indexOf('## crm') < markdown.indexOf('## sin grupo'));
  assert.match(renderSchemaMarkdown(emptySchema()), /Todavía no hay tablas/);
});

test('schemaPrompt arma un bloque corto con tablas y FK, o vacio sin esquema', async () => {
  const cwd = await workspace();
  assert.equal(schemaPrompt(cwd), '');
  await writeSchema(cwd, baseSchema());
  const block = schemaPrompt(cwd);
  assert.match(block, /## Esquema de la base/);
  assert.match(block, /db_schema/);
  assert.match(block, /- pedidos: id PK, usuario_id FK→usuarios\.id/);
  assert.match(block, /- usuarios: id PK, email VARCHAR\(255\)/);
  assert.doesNotMatch(block, /… y \d+ tabla/);
});

test('schemaPrompt acota tablas y columnas sin perder el aviso', async () => {
  const cwd = await workspace();
  const schema = emptySchema();
  for (let i = 0; i < 45; i += 1) {
    upsertTable(schema, {
      name: `tabla_${i}`,
      columns: Array.from({ length: 10 }, (_, n) => ({ name: `col_${n}`, type: 'INT' })),
    });
  }
  await writeSchema(cwd, schema);
  const block = schemaPrompt(cwd);
  assert.match(block, /… y 5 tablas más/);
  assert.match(block, /col_0 INT, col_1 INT, .*col_7 INT, \+2/);
});
