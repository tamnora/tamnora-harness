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

/* =========================================================
   POSICIONES (canvas de la consola)
   ========================================================= */

/** Medidas del layout, compartidas con el canvas de la consola. */
export const LAYOUT = {
  width: 260,
  gapX: 56,
  gapY: 36,
  columns: 4,
  headHeight: 58,
  rowHeight: 21,
  groupGap: 44,
};

const MAX_COORD = 200000;

function coordinate(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(0, Math.min(MAX_COORD, Math.round(number)));
}

/** Mueve una tabla a `(x, y)`. Devuelve `{ table, x, y }`. */
export function moveTable(schema, { table, x, y } = {}) {
  const target = findTable(schema, table);
  if (!target) throw new Error(`No hay una tabla "${table}" en el esquema.`);
  target.x = coordinate(x, target.x ?? 0);
  target.y = coordinate(y, target.y ?? 0);
  schema.updatedAt = new Date().toISOString();
  return { table: target.name, x: target.x, y: target.y };
}

/**
 * Alto estimado de una tarjeta: cabecera + una fila por columna. La columna con
 * FK lleva la referencia en una segunda linea (el canvas la dibuja a lo ancho,
 * asi no se corta el nombre), asi que cuenta dos filas.
 */
export function tableHeight(table) {
  const columns = table?.columns ?? [];
  const rows = Math.max(1, columns.length + columns.filter((column) => column.fk).length);
  return LAYOUT.headHeight + rows * LAYOUT.rowHeight + (table?.comment ? 20 : 0);
}

/** Nombres de las tablas que referencia cada tabla (sus FK, sin las que no resuelven). */
function referencesOf(schema) {
  const byId = new Map((schema.tables ?? []).map((table) => [table.id, table]));
  const refs = new Map();
  for (const table of schema.tables ?? []) {
    const targets = new Set();
    for (const column of table.columns ?? []) {
      const target = column.fk ? byId.get(column.fk.tableId) : null;
      if (target && target.name !== table.name) targets.add(target.name);
    }
    refs.set(table.name, targets);
  }
  return refs;
}

/**
 * Nivel de dependencia de cada tabla: 0 si no referencia a ninguna y
 * `1 + max(nivel de las referenciadas)` en el resto. Los ciclos se cortan (la
 * arista que vuelve a la pila no cuenta), asi que siempre termina.
 */
function dependencyLevels(refs) {
  const levels = new Map();
  const visit = (name, stack) => {
    if (levels.has(name)) return levels.get(name);
    if (stack.has(name)) return 0;
    stack.add(name);
    let level = 0;
    for (const target of refs.get(name) ?? []) {
      if (!refs.has(target)) continue;
      level = Math.max(level, visit(target, stack) + 1);
    }
    stack.delete(name);
    levels.set(name, level);
    return level;
  };
  for (const name of refs.keys()) visit(name, new Set());
  return levels;
}

/**
 * Grilla por grupos (`crm_*`), eligiendo siempre la columna mas corta para que
 * no se solapen. Es el layout de un esquema sin relaciones.
 */
function gridLayout(tables, columns) {
  const total = Math.max(1, Math.min(8, Math.round(Number(columns) || LAYOUT.columns)));
  const heights = Array.from({ length: total }, () => 0);
  const groups = new Map();
  for (const table of tables) {
    const group = tableGroup(table.name);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(table);
  }
  const order = [...groups.keys()].sort((a, b) => {
    if (a === b) return 0;
    if (!a) return 1;
    if (!b) return -1;
    return a.localeCompare(b, 'es');
  });
  const gap = 14;
  let bottom = 0;
  for (const key of order) {
    for (const column of heights.keys()) heights[column] = bottom;
    const list = groups.get(key).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    for (const table of list) {
      let shortest = 0;
      for (let i = 1; i < heights.length; i += 1) {
        if (heights[i] < heights[shortest]) shortest = i;
      }
      table.x = shortest * (LAYOUT.width + LAYOUT.gapX);
      table.y = heights[shortest];
      heights[shortest] += tableHeight(table) + LAYOUT.gapY;
    }
    bottom = Math.max(...heights) + gap + LAYOUT.groupGap;
  }
}

/**
 * Layout por relaciones: una columna por nivel de dependencia. La tabla que
 * lleva la FK queda a la izquierda de la referenciada, asi las curvas van hacia
 * adelante, y dentro de cada columna se ordena por la posicion media de los
 * destinos ya colocados (barycenter) para no cruzarlas de mas. Nunca solapa: una
 * columna por nivel y cada tarjeta apilada con su alto real.
 */
function layeredLayout(tables, refs) {
  const levels = dependencyLevels(refs);
  const layers = [];
  for (const table of tables) {
    const level = levels.get(table.name) ?? 0;
    if (!layers[level]) layers[level] = [];
    layers[level].push(table);
  }
  const maxLevel = layers.length - 1;
  const placed = new Map();
  for (let level = 0; level < layers.length; level += 1) {
    const layer = layers[level] ?? [];
    const middle = (name) => {
      const box = placed.get(name);
      return box ? box.y + box.height / 2 : null;
    };
    const barycenter = (table) => {
      const targets = [...(refs.get(table.name) ?? [])].map(middle).filter((y) => y !== null);
      return targets.length ? targets.reduce((sum, y) => sum + y, 0) / targets.length : Number.POSITIVE_INFINITY;
    };
    const sorted = [...layer].sort((a, b) => {
      const diff = barycenter(a) - barycenter(b);
      if (diff !== 0 && Number.isFinite(diff)) return diff;
      return a.name.localeCompare(b.name, 'es');
    });
    const x = (maxLevel - level) * (LAYOUT.width + LAYOUT.gapX);
    let y = 0;
    for (const table of sorted) {
      const height = tableHeight(table);
      table.x = x;
      table.y = y;
      placed.set(table.name, { y, height });
      y += height + LAYOUT.gapY;
    }
  }
}

/**
 * Ubica las tablas sin solaparse. Con relaciones las ordena por dependencia
 * (columnas por nivel; ver `layeredLayout`); sin relaciones cae a una grilla por
 * grupos de `columns` columnas. Es determinista: mismo esquema, mismas
 * posiciones. Devuelve cuantas movio.
 */
export function autoLayoutSchema(schema, { columns = LAYOUT.columns } = {}) {
  const tables = [...(schema?.tables ?? [])];
  if (!tables.length) return 0;
  const refs = referencesOf(schema);
  const conRelaciones = [...refs.values()].some((targets) => targets.size > 0);
  if (conRelaciones) layeredLayout(tables, refs);
  else gridLayout(tables, columns);
  schema.updatedAt = new Date().toISOString();
  return tables.length;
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

/* =========================================================
   IMPORTAR DDL (portado de db-schema-designer)
   ========================================================= */

export const MAX_SQL_BYTES = 4 * 1024 * 1024;

const SQL_TAIL = /^\s*(SET|USE|DROP|ALTER|GRANT|REVOKE|FLUSH|LOCK|UNLOCK|START|COMMIT|ROLLBACK|CALL|SHOW|DESCRIBE|EXPLAIN|LOAD|INTO|OUTFILE|DUMP)\b[^;]*;/gim;
const IDENT = /"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|(\w+)/;
const CONSTRAINT_RE = /\b(PRIMARY\s+KEY|NOT\s+NULL|NULL|UNIQUE|DEFAULT|REFERENCES|CHECK|AUTO_INCREMENT|AUTOINCREMENT|GENERATED|COMMENT|ON\s+UPDATE|CHARACTER\s+SET|COLLATE|CONSTRAINT)\b/i;

function identOf(...groups) {
  return groups.find((value) => value !== undefined && value !== null) ?? '';
}

/** Primer identificador de un fragmento (`"x"`, con backticks, `[x]` o `x`). */
function firstIdent(text) {
  const pattern = new RegExp('^\\s*(?:' + IDENT.source + ')', 'i');
  const match = pattern.exec(String(text ?? ''));
  return match ? identOf(match[1], match[2], match[3], match[4]) : '';
}

/** Separa por comas de primer nivel, respetando paréntesis y strings. */
function splitTopLevel(text, separator = ',') {
  const items = [];
  let depth = 0;
  let current = '';
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (quote) {
      current += ch;
      if (ch === quote && next === quote) {
        current += next;
        i += 1;
      } else if (ch === quote) quote = '';
      else if (ch === '\\') {
        current += next ?? '';
        i += 1;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === separator && depth === 0) {
      items.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) items.push(current);
  return items;
}

/** Todas las sentencias `CREATE TABLE` del dump: `{ name, body }`. */
export function parseCreateTables(sql) {
  const text = String(sql ?? '');
  const results = [];
  const regex = /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?/gi;
  let match;
  while ((match = regex.exec(text)) !== null) {
    let i = match.index + match[0].length;
    while (i < text.length && /\s/.test(text[i])) i += 1;
    let name = '';
    if (text[i] === '`' || text[i] === '"' || text[i] === '[') {
      const close = text[i] === '[' ? ']' : text[i];
      i += 1;
      while (i < text.length && text[i] !== close) {
        name += text[i];
        i += 1;
      }
      if (text[i] === close) i += 1;
    } else {
      while (i < text.length && /[A-Za-z0-9_$.]/.test(text[i])) {
        name += text[i];
        i += 1;
      }
    }
    // `esquema.tabla` (Postgres) -> quedarse con la tabla.
    name = name.split('.').pop() ?? name;
    while (i < text.length && text[i] !== '(' && text[i] !== ';') i += 1;
    if (text[i] !== '(') continue;
    const start = i + 1;
    let depth = 1;
    let quote = '';
    i += 1;
    while (i < text.length && depth > 0) {
      const ch = text[i];
      const next = text[i + 1];
      if (quote) {
        if (ch === quote && next === quote) i += 1;
        else if (ch === quote) quote = '';
        else if (ch === '\\') i += 1;
      } else if (ch === '`' || ch === '"' || ch === "'") quote = ch;
      else if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      i += 1;
    }
    results.push({ name, body: text.slice(start, i - 1) });
  }
  return results;
}

/** Una columna del DDL (o `null` si no se entiende). */
function parseColumnDefinition(definition) {
  const text = String(definition ?? '').trim();
  if (!text) return null;
  const namePattern = new RegExp('^\\s*(?:' + IDENT.source + ')\\s+([\\s\\S]+)$', 'i');
  const nameMatch = namePattern.exec(text);
  if (!nameMatch) return null;
  const name = identOf(nameMatch[1], nameMatch[2], nameMatch[3], nameMatch[4]);
  const rest0 = nameMatch[5];
  if (!name || !rest0) return null;
  let rest = rest0.trim();
  const keyword = CONSTRAINT_RE.exec(rest);
  const type = (keyword ? rest.slice(0, keyword.index) : rest).replace(/\s+/g, ' ').trim();
  if (!/^[A-Za-z]/.test(type)) return null;
  rest = keyword ? rest.slice(keyword.index) : '';
  const column = {
    name,
    type: type.slice(0, MAX_TYPE),
    pk: /\bPRIMARY\s+KEY\b/i.test(rest),
    nn: /\bNOT\s+NULL\b/i.test(rest),
    unique: /\bUNIQUE\b/i.test(rest),
  };
  if (column.pk) column.nn = true;
  const refPattern = new RegExp(
    '\\bREFERENCES\\s+(?:' + IDENT.source + ')\\s*\\(\\s*(?:' + IDENT.source + ')\\s*\\)',
    'i'
  );
  const ref = refPattern.exec(rest);
  if (ref) {
    column.ref = {
      table: identOf(ref[1], ref[2], ref[3], ref[4]),
      column: identOf(ref[5], ref[6], ref[7], ref[8]),
    };
    column.nn = true;
  }
  return column;
}

/**
 * Lee un dump/DDL y devuelve las tablas con sus columnas y FK pendientes
 * (resueltas por nombre). No toca el esquema: eso lo hace `importSql`.
 */
export function parseSqlDdl(sql) {
  const raw = String(sql ?? '');
  if (!raw.trim()) throw new Error('Pasá el DDL: no hay SQL para leer.');
  if (Buffer.byteLength(raw, 'utf8') > MAX_SQL_BYTES) {
    throw new Error(`El SQL supera el máximo de ${Math.round(MAX_SQL_BYTES / 1024)} KB.`);
  }
  const text = raw
    .replace(/\r\n/g, '\n')
    .replace(/\/\*!.*?\*\//g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*--.*$/gm, '')
    .replace(/^[ \t]*#.*$/gm, '')
    .replace(/DELIMITER\s+(?:\/\/|\$\$)[\s\S]*?DELIMITER\s*;/gi, '')
    .replace(SQL_TAIL, '');

  const warnings = [];
  const tables = [];
  for (const definition of parseCreateTables(text)) {
    const name = String(definition.name ?? '').trim();
    if (!isValidName(name)) {
      warnings.push(`Tabla ignorada por nombre inválido: "${name}".`);
      continue;
    }
    const columns = [];
    const uniques = [];
    const fks = [];
    let primary = [];
    for (const item of splitTopLevel(definition.body)) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      const primaryMatch = /^(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(trimmed);
      if (primaryMatch) {
        primary = splitTopLevel(primaryMatch[1]).map(firstIdent).filter(Boolean);
        continue;
      }
      const uniqueMatch = /^(?:CONSTRAINT\s+\S+\s+)?UNIQUE\s+(?:KEY\s+)?(?:\S+\s+)?\(([^)]+)\)/i.exec(trimmed);
      if (uniqueMatch) {
        uniques.push(...splitTopLevel(uniqueMatch[1]).map(firstIdent).filter(Boolean));
        continue;
      }
      const fkPattern = new RegExp(
        '^(?:CONSTRAINT\\s+\\S+\\s+)?FOREIGN\\s+KEY\\s*\\(\\s*(?:' +
          IDENT.source +
          ')\\s*\\)\\s*REFERENCES\\s+(?:' +
          IDENT.source +
          ')\\s*\\(\\s*(?:' +
          IDENT.source +
          ')\\s*\\)',
        'i'
      );
      const fkMatch = fkPattern.exec(trimmed);
      if (fkMatch) {
        fks.push({
          from: identOf(fkMatch[1], fkMatch[2], fkMatch[3], fkMatch[4]),
          toTable: identOf(fkMatch[5], fkMatch[6], fkMatch[7], fkMatch[8]),
          toColumn: identOf(fkMatch[9], fkMatch[10], fkMatch[11], fkMatch[12]),
        });
        continue;
      }
      if (/^(?:CONSTRAINT\s+\S+\s+)?(?:KEY|INDEX|CHECK|FULLTEXT|SPATIAL)\b/i.test(trimmed)) continue;
      if (/^CONSTRAINT\s+/i.test(trimmed)) continue;
      const column = parseColumnDefinition(trimmed);
      if (!column) {
        warnings.push(`${name}: no se entendió la definición "${trimmed.slice(0, 80)}".`);
        continue;
      }
      if (column.ref) fks.push({ from: column.name, toTable: column.ref.table, toColumn: column.ref.column });
      delete column.ref;
      columns.push(column);
    }
    if (!columns.length) {
      warnings.push(`Tabla "${name}" sin columnas válidas; se ignoró.`);
      continue;
    }
    for (const column of columns) {
      const lower = column.name.toLowerCase();
      if (primary.some((item) => item.toLowerCase() === lower)) {
        column.pk = true;
        column.nn = true;
      }
      if (uniques.some((item) => item.toLowerCase() === lower)) column.unique = true;
    }
    tables.push({ name, columns, fks });
  }
  if (!tables.length) warnings.push('No se encontraron sentencias CREATE TABLE válidas.');
  return { tables, warnings };
}

/**
 * Aplica un DDL sobre el esquema. `mode: 'merge'` (default) agrega y actualiza
 * sin borrar lo que ya estaba; `'replace'` arranca de cero.
 */
export function importSql(schema, sql, { mode = 'merge' } = {}) {
  const parsed = parseSqlDdl(sql);
  const warnings = [...parsed.warnings];
  const target = mode === 'replace' ? { ...emptySchema(), engine: schema?.engine ?? 'mysql' } : schema;
  if (!target) throw new Error('Falta el esquema de destino.');
  let tables = 0;
  let columns = 0;
  for (const table of parsed.tables) {
    const valid = table.columns.filter((column) => {
      if (isValidName(column.name)) return true;
      warnings.push(`${table.name}: columna ignorada por nombre inválido "${column.name}".`);
      return false;
    });
    if (!valid.length) continue;
    upsertTable(target, { name: table.name, columns: valid });
    tables += 1;
    columns += valid.length;
  }
  let relations = 0;
  for (const table of parsed.tables) {
    for (const fk of table.fks) {
      try {
        setRelation(target, { from: `${table.name}.${fk.from}`, to: `${fk.toTable}.${fk.toColumn}` });
        relations += 1;
      } catch (error) {
        warnings.push(`FK ${table.name}.${fk.from} → ${fk.toTable}.${fk.toColumn} ignorada: ${error.message}`);
      }
    }
  }
  target.engine = String(schema?.engine ?? target.engine ?? 'mysql');
  target.updatedAt = new Date().toISOString();
  return { schema: target, tables, columns, relations, warnings: [...new Set(warnings)].slice(0, 20) };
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
