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
  parseSqlDdl,
  importSql,
  MAX_SQL_BYTES,
  LAYOUT,
  moveTable,
  tableHeight,
  autoLayoutSchema,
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

const DDL = `
-- dump de ejemplo
/*!40101 SET NAMES utf8 */;
SET FOREIGN_KEY_CHECKS=0;
USE crm;

CREATE TABLE \`crm_clientes\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`nombre\` VARCHAR(180) NOT NULL COMMENT 'razon social',
  \`email\` VARCHAR(255) DEFAULT NULL,
  \`vendedor_id\` INT NOT NULL,
  \`activo\` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_email\` (\`email\`),
  KEY \`idx_nombre\` (\`nombre\`),
  CONSTRAINT \`fk_cliente_vendedor\` FOREIGN KEY (\`vendedor_id\`) REFERENCES \`crm_vendedores\` (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE crm_vendedores (
  id INT NOT NULL,
  email VARCHAR(255) NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB;

CREATE TABLE crm_notas (
  id INT NOT NULL,
  cliente_id INT NOT NULL REFERENCES crm_clientes(id),
  texto TEXT,
  PRIMARY KEY (id)
);
`;

test('parseSqlDdl lee columnas, PK, UNIQUE y FK (inline y por tabla)', () => {
  const { tables, warnings } = parseSqlDdl(DDL);
  assert.deepEqual(tables.map((t) => t.name), ['crm_clientes', 'crm_vendedores', 'crm_notas']);
  assert.deepEqual(warnings, []);

  const clientes = tables[0];
  assert.deepEqual(clientes.columns.map((c) => c.name), ['id', 'nombre', 'email', 'vendedor_id', 'activo']);
  const id = clientes.columns[0];
  assert.equal(id.pk, true);
  assert.equal(id.nn, true);
  assert.equal(id.type, 'INT');
  const email = clientes.columns[2];
  assert.equal(email.unique, true);
  assert.equal(email.type, 'VARCHAR(255)');
  assert.equal(clientes.columns[3].type, 'INT');
  assert.deepEqual(clientes.fks, [{ from: 'vendedor_id', toTable: 'crm_vendedores', toColumn: 'id' }]);
  // La FK inline también se detecta.
  assert.deepEqual(tables[2].fks, [{ from: 'cliente_id', toTable: 'crm_clientes', toColumn: 'id' }]);
});

test('parseSqlDdl ignora comentarios, SET/USE/DROP y rechaza lo vacío', () => {
  const { tables } = parseSqlDdl(`-- nada\nSET NAMES utf8;\nDROP TABLE IF EXISTS x;\n/* bloque */\n`);
  assert.deepEqual(tables, []);
  assert.throws(() => parseSqlDdl('   '), /no hay SQL para leer/);
  assert.throws(() => parseSqlDdl('x'.repeat(MAX_SQL_BYTES + 10)), /supera el máximo/);
  // CREATE VIEW no se confunde con una tabla.
  const view = parseSqlDdl('CREATE VIEW v AS SELECT 1;');
  assert.deepEqual(view.tables, []);
});

test('importSql vuelca el DDL y resuelve las relaciones por nombre', () => {
  const result = importSql(emptySchema(), DDL);
  assert.equal(result.tables, 3);
  assert.equal(result.columns, 10);
  assert.equal(result.relations, 2);
  assert.deepEqual(result.warnings, []);
  const clientes = result.schema.tables.find((t) => t.name === 'crm_clientes');
  const vendedores = result.schema.tables.find((t) => t.name === 'crm_vendedores');
  assert.deepEqual(relationLabel(result.schema, clientes.columns[3]), 'crm_vendedores.id');
  assert.equal(vendedores.columns.length, 2);
});

test('importSql merge conserva lo que ya estaba y replace arranca de cero', () => {
  const existente = emptySchema();
  upsertTable(existente, {
    name: 'pedidos',
    columns: [
      { name: 'id', type: 'INT', pk: true },
      { name: 'usuario_id', type: 'INT' },
    ],
  });
  const merged = importSql(existente, DDL);
  assert.deepEqual(
    merged.schema.tables.map((t) => t.name).sort(),
    ['crm_clientes', 'crm_notas', 'crm_vendedores', 'pedidos']
  );
  const replaced = importSql(existente, DDL, { mode: 'replace' });
  assert.deepEqual(
    replaced.schema.tables.map((t) => t.name).sort(),
    ['crm_clientes', 'crm_notas', 'crm_vendedores']
  );
});

test('importSql avisa de las FK que no puede resolver', () => {
  const sql = `CREATE TABLE notas (
    id INT NOT NULL PRIMARY KEY,
    cliente_id INT NOT NULL REFERENCES clientes_fantasma(id)
  );`;
  const result = importSql(emptySchema(), sql);
  assert.equal(result.tables, 1);
  assert.equal(result.relations, 0);
  assert.match(result.warnings.join(' '), /clientes_fantasma/);
});

test('moveTable mueve, acota las coordenadas y falla con una tabla inexistente', () => {
  const schema = emptySchema();
  upsertTable(schema, { name: 'usuarios', columns: [{ name: 'id', type: 'INT', pk: true }] });
  assert.deepEqual(moveTable(schema, { table: 'usuarios', x: 120, y: 40 }), {
    table: 'usuarios',
    x: 120,
    y: 40,
  });
  assert.equal(schema.tables[0].x, 120);
  // Fuera de rango: negativos a 0 y el resto al tope, redondeado.
  assert.deepEqual(moveTable(schema, { table: 'usuarios', x: -80, y: 99.4 }), { table: 'usuarios', x: 0, y: 99 });
  assert.equal(moveTable(schema, { table: 'usuarios', x: 'nada' }).x, 0);
  assert.equal(moveTable(schema, { table: 'usuarios', y: 9e9 }).y, 200000);
  assert.throws(() => moveTable(schema, { table: 'fantasma', x: 1, y: 1 }), /No hay una tabla "fantasma"/);
});

test('autoLayoutSchema ubica todo, no solapa y es determinista', () => {
  const schema = emptySchema();
  for (const name of ['crm_clientes', 'crm_vendedores', 'crm_notas', 'pedidos', 'usuarios', 'facturas']) {
    upsertTable(schema, {
      name,
      columns: Array.from({ length: 3 }, (_, i) => ({ name: `col_${i}`, type: 'INT' })),
    });
  }
  assert.equal(autoLayoutSchema(schema), 6);
  const cajas = schema.tables.map((table) => ({
    name: table.name,
    x1: table.x,
    y1: table.y,
    x2: table.x + LAYOUT.width,
    y2: table.y + tableHeight(table),
  }));
  for (const caja of cajas) {
    assert.ok(caja.x1 >= 0 && caja.y1 >= 0, `${caja.name} quedo en negativo`);
  }
  for (let i = 0; i < cajas.length; i += 1) {
    for (let j = i + 1; j < cajas.length; j += 1) {
      const a = cajas[i];
      const b = cajas[j];
      const solapa = a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
      assert.equal(solapa, false, `${a.name} se solapa con ${b.name}`);
    }
  }
  // Mismo esquema, mismas posiciones.
  const primera = cajas.map((c) => `${c.name}:${c.x1},${c.y1}`).join('|');
  autoLayoutSchema(schema);
  const segunda = schema.tables.map((t) => `${t.name}:${t.x},${t.y}`).join('|');
  assert.equal(segunda, primera);
});

test('autoLayoutSchema ordena por relaciones: una columna por nivel y sin solapes', () => {
  const schema = emptySchema();
  for (const name of ['cuentas', 'personas', 'alumnos', 'tutores', 'pagos', 'detalle_pagos']) {
    upsertTable(schema, { name, columns: [{ name: 'id', type: 'INT', pk: true }, { name: 'ref', type: 'INT' }] });
  }
  setRelation(schema, { from: 'alumnos.ref', to: 'personas.id' });
  setRelation(schema, { from: 'alumnos.id', to: 'cuentas.id' });
  setRelation(schema, { from: 'tutores.ref', to: 'personas.id' });
  setRelation(schema, { from: 'detalle_pagos.ref', to: 'pagos.id' });
  setRelation(schema, { from: 'pagos.ref', to: 'cuentas.id' });
  autoLayoutSchema(schema);

  const porNombre = new Map(schema.tables.map((table) => [table.name, table]));
  // `cuentas` y `personas` no referencian a nadie: van a la derecha.
  // `pagos` referencia a `cuentas` y `detalle_pagos` a `pagos`: dos niveles mas.
  assert.ok(porNombre.get('detalle_pagos').x < porNombre.get('pagos').x, 'la hija va a la izquierda del padre');
  assert.ok(porNombre.get('pagos').x < porNombre.get('cuentas').x);
  assert.ok(porNombre.get('alumnos').x < porNombre.get('personas').x);
  assert.equal(porNombre.get('cuentas').x, porNombre.get('personas').x, 'mismo nivel, misma columna');
  assert.equal(porNombre.get('alumnos').x, porNombre.get('pagos').x);
  assert.equal(porNombre.get('tutores').x, porNombre.get('alumnos').x);

  const cajas = schema.tables.map((table) => ({
    name: table.name,
    x1: table.x,
    y1: table.y,
    x2: table.x + LAYOUT.width,
    y2: table.y + tableHeight(table),
  }));
  for (let i = 0; i < cajas.length; i += 1) {
    assert.ok(cajas[i].x1 >= 0 && cajas[i].y1 >= 0, `${cajas[i].name} quedo en negativo`);
    for (let j = i + 1; j < cajas.length; j += 1) {
      const a = cajas[i];
      const b = cajas[j];
      const solapa = a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2;
      assert.equal(solapa, false, `${a.name} se solapa con ${b.name}`);
    }
  }
  // Determinista: mismo esquema, mismas posiciones.
  const primera = schema.tables.map((t) => `${t.name}:${t.x},${t.y}`).join('|');
  autoLayoutSchema(schema);
  assert.equal(schema.tables.map((t) => `${t.name}:${t.x},${t.y}`).join('|'), primera);
});

test('autoLayoutSchema corta los ciclos de FK y no se cuelga', () => {
  const schema = emptySchema();
  for (const name of ['a_uno', 'b_uno']) {
    upsertTable(schema, { name, columns: [{ name: 'id', type: 'INT', pk: true }, { name: 'ref', type: 'INT' }] });
  }
  setRelation(schema, { from: 'a_uno.ref', to: 'b_uno.id' });
  setRelation(schema, { from: 'b_uno.ref', to: 'a_uno.id' });
  assert.equal(autoLayoutSchema(schema), 2);
  const [uno, dos] = schema.tables;
  assert.notEqual(uno.x, dos.x, 'en un ciclo las dos no pueden quedar en la misma columna');
  assert.equal(uno.y, 0);
  assert.equal(dos.y, 0);
});

test('autoLayoutSchema agrupa por prefijo y acepta columnas', () => {
  const schema = emptySchema();
  upsertTable(schema, { name: 'crm_clientes', columns: [{ name: 'id', type: 'INT', pk: true }] });
  upsertTable(schema, { name: 'crm_notas', columns: [{ name: 'id', type: 'INT', pk: true }] });
  upsertTable(schema, { name: 'pedidos', columns: [{ name: 'id', type: 'INT', pk: true }] });
  autoLayoutSchema(schema, { columns: 1 });
  const [clientes, notas, pedidos] = schema.tables;
  // Con una sola columna, los tres grupos van uno debajo del otro.
  assert.equal(clientes.x, 0);
  assert.equal(notas.x, 0);
  assert.ok(notas.y > clientes.y);
  assert.ok(pedidos.y > notas.y);
  assert.equal(autoLayoutSchema(emptySchema()), 0);
});


