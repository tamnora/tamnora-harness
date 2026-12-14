// Esquema de la base por proyecto: `<cwd>/.tamnora/db-schema/` con un
// `schema.json` (fuente de verdad) y un `schema.md` (índice legible). Lo
// escribe el agente (tool `db_schema`) para no tener que redescubrir la
// composición de la base en cada sesión. Es puro: solo toca el filesystem del
// cwd.
//
// El JSON conserva el formato del diseñador visual de esquemas (`db-schema-designer`):
// `tables[].{ id, name, x, y, columns[] }`, cada columna con
// `{ id, name, type, pk, nn, unique, fk }` y `fk = { tableId, columnId }`. Así
// un `schema.json` se puede abrir tal cual en ese diseñador.

import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DB_SCHEMA_DIR = '.tamnora/db-schema';
export const SCHEMA_JSON = 'schema.json';
export const SCHEMA_MARKDOWN = 'schema.md';
export const MAX_PROMPT_TABLES = 40;
export const MAX_PROMPT_COLUMNS = 8;

const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_$]*$/;
const MAX_NAME = 64;
const MAX_TYPE = 64;

/** Carpeta del esquema del proyecto. */
export function schemaRoot(cwd = process.cwd()) {
  return path.join(cwd, '.tamnora', 'db-schema');
}

export function schemaJsonPath(cwd) {
  return path.join(schemaRoot(cwd), SCHEMA_JSON);
}

export function schemaMarkdownPath(cwd) {
  return path.join(schemaRoot(cwd), SCHEMA_MARKDOWN);
}

export function emptySchema() {
  return { version: 1, engine: 'mysql', updatedAt: '', tables: [], nextTableId: 1, nextColumnId: 1 };
}

/** Nombre de tabla/columna valido (sin espacios ni puntos). */
export function isValidName(value) {
  const text = String(value ?? '').trim();
  return text.length > 0 && text.length <= MAX_NAME && NAME_PATTERN.test(text);
}

function requireName(value, kind) {
  const text = String(value ?? '').trim();
  if (!isValidName(text)) {
    throw new Error(`Nombre de ${kind} inválido: "${text}". Usá letras, números y "_" (sin espacios ni puntos).`);
  }
  return text;
}

function requireType(value) {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!text) throw new Error('Falta el tipo de la columna (por ejemplo INT, VARCHAR(255), DATETIME).');
  if (text.length > MAX_TYPE) throw new Error(`Tipo de columna demasiado largo: "${text.slice(0, MAX_TYPE)}…".`);
  return text;
}

function uniqueId(prefix, taken, next) {
  let n = next;
  while (!n || taken.has(`${prefix}_${n}`)) n += 1;
  return { id: `${prefix}_${n}`, next: n + 1 };
}

function normalizeColumn(col, taken, nextColumnId) {
  const name = requireName(col?.name, 'columna');
  let id = String(col?.id ?? '').trim();
  let next = nextColumnId;
  if (!id || taken.has(id)) {
    const made = uniqueId('c', taken, next);
    id = made.id;
    next = made.next;
  }
  taken.add(id);
  const fk = col?.fk && typeof col.fk === 'object' && col.fk.tableId && col.fk.columnId
    ? { tableId: String(col.fk.tableId), columnId: String(col.fk.columnId) }
    : null;
  return {
    column: {
      id,
      name,
      type: col?.type ? String(col.type).trim().slice(0, MAX_TYPE) : 'TEXT',
      pk: col?.pk === true,
      nn: col?.nn === true || col?.pk === true,
      unique: col?.unique === true,
      fk,
    },
    next,
  };
}

/**
 * Normaliza un esquema leido de disco (o armado a mano): valida nombres, asigna
 * ids faltantes y ordena los contadores. Las columnas con nombre invalido se
 * descartan; una tabla con nombre invalido tambien.
 */
export function normalizeSchema(data) {
  const source = data && typeof data === 'object' ? data : {};
  const schema = {
    version: 1,
    engine: String(source.engine ?? 'mysql').trim() || 'mysql',
    updatedAt: String(source.updatedAt ?? '').trim(),
    tables: [],
    nextTableId: Math.max(1, Number(source.nextTableId) || 1),
    nextColumnId: Math.max(1, Number(source.nextColumnId) || 1),
  };
  const tableIds = new Set();
  const columnIds = new Set();
  for (const table of Array.isArray(source.tables) ? source.tables : []) {
    const name = String(table?.name ?? '').trim();
    if (!isValidName(name)) continue;
    let id = String(table?.id ?? '').trim();
    if (!id || tableIds.has(id)) {
      const made = uniqueId('t', tableIds, schema.nextTableId);
      id = made.id;
      schema.nextTableId = made.next;
    }
    tableIds.add(id);
    const columns = [];
    for (const col of Array.isArray(table?.columns) ? table.columns : []) {
      if (!isValidName(col?.name)) continue;
      const normalized = normalizeColumn(col, columnIds, schema.nextColumnId);
      schema.nextColumnId = normalized.next;
      columns.push(normalized.column);
    }
    schema.tables.push({
      id,
      name,
      x: Number.isFinite(Number(table?.x)) ? Number(table.x) : 0,
      y: Number.isFinite(Number(table?.y)) ? Number(table.y) : 0,
      comment: String(table?.comment ?? '').trim().slice(0, 280),
      columns,
    });
  }
  return schema;
}

/** Esquema guardado del proyecto. `null` si no hay archivo o esta roto. */
export function readSchema(cwd) {
  let raw;
  try {
    raw = readFileSync(schemaJsonPath(cwd), 'utf8');
  } catch {
    return null;
  }
  try {
    return normalizeSchema(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function findTable(schema, name) {
  const needle = String(name ?? '').trim().toLowerCase();
  return (schema?.tables ?? []).find((t) => t.name.toLowerCase() === needle) ?? null;
}

function findColumn(table, name) {
  const needle = String(name ?? '').trim().toLowerCase();
  return (table?.columns ?? []).find((c) => c.name.toLowerCase() === needle) ?? null;
}

/** `tabla.columna` -> `{ table, column }`. */
export function parseColumnRef(value) {
  const text = String(value ?? '').trim();
  const at = text.indexOf('.');
  if (at <= 0 || at === text.length - 1) {
    throw new Error(`Referencia inválida: "${text}". Usá el formato tabla.columna.`);
  }
  return { table: text.slice(0, at).trim(), column: text.slice(at + 1).trim() };
}

/** Crea o actualiza una tabla. `columns` hace merge por nombre (no borra). */
export function upsertTable(schema, { name, comment, columns } = {}) {
  const tableName = requireName(name, 'tabla');
  let table = findTable(schema, tableName);
  let created = false;
  if (!table) {
    const made = uniqueId('t', new Set(schema.tables.map((t) => t.id)), schema.nextTableId);
    schema.nextTableId = made.next;
    table = { id: made.id, name: tableName, x: 0, y: 0, comment: '', columns: [] };
    schema.tables.push(table);
    created = true;
  }
  if (comment !== undefined) table.comment = String(comment ?? '').trim().slice(0, 280);
  const list = Array.isArray(columns) ? columns : [];
  const added = [];
  const updated = [];
  for (const col of list) {
    const colName = requireName(col?.name, 'columna');
    const type = requireType(col?.type ?? findColumn(table, colName)?.type);
    const existing = findColumn(table, colName);
    if (existing) {
      existing.type = type;
      if (col.pk !== undefined) existing.pk = col.pk === true;
      if (col.nn !== undefined) existing.nn = col.nn === true || existing.pk;
      if (col.unique !== undefined) existing.unique = col.unique === true;
      if (existing.pk) existing.nn = true;
      updated.push(existing.name);
      continue;
    }
    const taken = new Set(schema.tables.flatMap((t) => t.columns.map((c) => c.id)));
    const made = uniqueId('c', taken, schema.nextColumnId);
    schema.nextColumnId = made.next;
    table.columns.push({
      id: made.id,
      name: colName,
      type,
      pk: col.pk === true,
      nn: col.nn === true || col.pk === true,
      unique: col.unique === true,
      fk: null,
    });
    added.push(colName);
  }
  schema.updatedAt = new Date().toISOString();
  return { table, created, added, updated };
}

/** Borra una tabla y limpia las FK que apuntaban a ella. */
export function removeTable(schema, name) {
  const table = findTable(schema, name);
  if (!table) throw new Error(`No hay una tabla "${name}" en el esquema.`);
  const ids = new Set(table.columns.map((c) => c.id));
  for (const other of schema.tables) {
    for (const col of other.columns) {
      if (col.fk && col.fk.tableId === table.id && ids.has(col.fk.columnId)) col.fk = null;
    }
  }
  schema.tables = schema.tables.filter((t) => t.id !== table.id);
  schema.updatedAt = new Date().toISOString();
  return { name: table.name, columns: table.columns.length };
}

/** Agrega o actualiza una columna suelta. */
export function setColumn(schema, { table, column, type, pk, nn, unique } = {}) {
  const target = findTable(schema, table);
  if (!target) throw new Error(`No hay una tabla "${table}" en el esquema.`);
  const colName = requireName(column, 'columna');
  const existing = findColumn(target, colName);
  if (existing) {
    if (type !== undefined) existing.type = requireType(type);
    if (pk !== undefined) existing.pk = pk === true;
    if (nn !== undefined) existing.nn = nn === true;
    if (unique !== undefined) existing.unique = unique === true;
    if (existing.pk) existing.nn = true;
    schema.updatedAt = new Date().toISOString();
    return { table: target.name, column: existing.name, created: false };
  }
  const taken = new Set(schema.tables.flatMap((t) => t.columns.map((c) => c.id)));
  const made = uniqueId('c', taken, schema.nextColumnId);
  schema.nextColumnId = made.next;
  target.columns.push({
    id: made.id,
    name: colName,
    type: requireType(type),
    pk: pk === true,
    nn: nn === true || pk === true,
    unique: unique === true,
    fk: null,
  });
  schema.updatedAt = new Date().toISOString();
  return { table: target.name, column: colName, created: true };
}

/** Borra una columna y limpia las FK que la apuntaban. */
export function dropColumn(schema, { table, column } = {}) {
  const target = findTable(schema, table);
  if (!target) throw new Error(`No hay una tabla "${table}" en el esquema.`);
  const existing = findColumn(target, column);
  if (!existing) throw new Error(`No hay una columna "${column}" en "${target.name}".`);
  for (const other of schema.tables) {
    for (const col of other.columns) {
      if (col.fk && col.fk.tableId === target.id && col.fk.columnId === existing.id) col.fk = null;
    }
  }
  target.columns = target.columns.filter((c) => c.id !== existing.id);
  schema.updatedAt = new Date().toISOString();
  return { table: target.name, column: existing.name };
}

/** Marca `from` (tabla.columna) como FK de `to` (tabla.columna). */
export function setRelation(schema, { from, to } = {}) {
  const source = parseColumnRef(from);
  const target = parseColumnRef(to);
  const sourceTable = findTable(schema, source.table);
  if (!sourceTable) throw new Error(`No hay una tabla "${source.table}" en el esquema.`);
  const sourceColumn = findColumn(sourceTable, source.column);
  if (!sourceColumn) throw new Error(`No hay una columna "${source.column}" en "${sourceTable.name}".`);
  const targetTable = findTable(schema, target.table);
  if (!targetTable) throw new Error(`No hay una tabla "${target.table}" en el esquema.`);
  const targetColumn = findColumn(targetTable, target.column);
  if (!targetColumn) throw new Error(`No hay una columna "${target.column}" en "${targetTable.name}".`);
  if (sourceTable.id === targetTable.id && sourceColumn.id === targetColumn.id) {
    throw new Error('Una columna no puede referenciarse a sí misma.');
  }
  sourceColumn.fk = { tableId: targetTable.id, columnId: targetColumn.id };
  sourceColumn.nn = true;
  schema.updatedAt = new Date().toISOString();
  return { from: `${sourceTable.name}.${sourceColumn.name}`, to: `${targetTable.name}.${targetColumn.name}` };
}

/** `tabla.columna` destino de una FK, o `''`. */
export function relationLabel(schema, column) {
  if (!column?.fk) return '';
  const table = (schema.tables ?? []).find((t) => t.id === column.fk.tableId);
  const target = table?.columns.find((c) => c.id === column.fk.columnId);
  if (!table || !target) return '';
  return `${table.name}.${target.name}`;
}

/** Agrupa por prefijo del nombre (`crm_clientes` -> `crm`), como el diseñador. */
export function tableGroup(name) {
  const match = /^([A-Za-z]+)_/.exec(String(name ?? ''));
  return match && match[1].length >= 3 ? match[1].toLowerCase() : '';
}

function columnLine(schema, column) {
  const flags = [];
  if (column.pk) flags.push('PK');
  if (column.nn && !column.pk) flags.push('NN');
  if (column.unique) flags.push('UNIQUE');
  const relation = relationLabel(schema, column);
  if (relation) flags.push(`FK → ${relation}`);
  const extra = flags.length ? ` · ${flags.join(' · ')}` : '';
  return `- \`${column.name}\` ${column.type}${extra}`;
}

/** Índice markdown del esquema (se guarda junto al JSON). */
export function renderSchemaMarkdown(schema) {
  const tables = schema?.tables ?? [];
  const header = ['# Esquema de la base', ''];
  if (!tables.length) return [...header, 'Todavía no hay tablas registradas.'].join('\n');
  const stamp = String(schema.updatedAt ?? '').slice(0, 16).replace('T', ' ');
  header.push(
    `Motor: ${schema.engine || 'mysql'} · ${tables.length} tabla${tables.length === 1 ? '' : 's'}${stamp ? ` · actualizado ${stamp}` : ''}`
  );
  const groups = new Map();
  for (const table of tables) {
    const group = tableGroup(table.name);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(table);
  }
  const keys = [...groups.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'es')));
  for (const key of keys) {
    header.push('', `## ${key || 'sin grupo'}`);
    for (const table of groups.get(key).sort((a, b) => a.name.localeCompare(b.name, 'es'))) {
      const count = table.columns.length;
      header.push('', `### ${table.name}${table.comment ? ` — ${table.comment}` : ''}`, `${count} columna${count === 1 ? '' : 's'}`);
      if (!count) header.push('- (sin columnas)');
      for (const column of table.columns) header.push(columnLine(schema, column));
    }
  }
  const relations = [];
  for (const table of tables) {
    for (const column of table.columns) {
      const relation = relationLabel(schema, column);
      if (relation) relations.push(`- \`${table.name}.${column.name}\` → \`${relation}\``);
    }
  }
  if (relations.length) header.push('', '## Relaciones', '', ...relations.sort());
  return header.join('\n');
}

/** Guarda el JSON y reescribe el markdown derivado. */
export async function writeSchema(cwd, schema) {
  const normalized = normalizeSchema(schema);
  normalized.updatedAt = new Date().toISOString();
  const root = schemaRoot(cwd);
  await mkdir(root, { recursive: true });
  await writeFile(schemaJsonPath(cwd), `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
  await writeFile(schemaMarkdownPath(cwd), `${renderSchemaMarkdown(normalized)}\n`, 'utf8');
  return normalized;
}

/**
 * Bloque de system prompt con el índice del esquema (tablas y columnas clave),
 * acotado. '' si no hay esquema guardado.
 */
export function schemaPrompt(cwd) {
  const schema = readSchema(cwd);
  if (!schema || !schema.tables.length) return '';
  const lines = [
    '## Esquema de la base',
    'La composición de la base de este proyecto está en `.tamnora/db-schema/` (JSON + índice markdown). Mantenela con la tool `db_schema` cuando toques tablas, columnas o relaciones.',
    '',
    `${schema.engine || 'mysql'} · ${schema.tables.length} tabla${schema.tables.length === 1 ? '' : 's'}`,
  ];
  const shown = schema.tables.slice(0, MAX_PROMPT_TABLES).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  for (const table of shown) {
    const columns = table.columns.slice(0, MAX_PROMPT_COLUMNS).map((column) => {
      const marks = [];
      if (column.pk) marks.push('PK');
      const relation = relationLabel(schema, column);
      if (relation) marks.push(`FK→${relation}`);
      return marks.length ? `${column.name} ${marks.join(' ')}` : `${column.name} ${column.type}`;
    });
    const rest = table.columns.length > MAX_PROMPT_COLUMNS ? `, +${table.columns.length - MAX_PROMPT_COLUMNS}` : '';
    lines.push(`- ${table.name}: ${columns.join(', ') || '(sin columnas)'}${rest}`);
  }
  const hidden = schema.tables.length - shown.length;
  if (hidden > 0) lines.push(`- … y ${hidden} tabla${hidden === 1 ? '' : 's'} más (db_schema read las muestra).`);
  return lines.join('\n');
}
