// Esquema de la base del proyecto (`<cwd>/.tamnora/db-schema`). Lo escribe el
// agente con la tool `db_schema`; la consola lo muestra en la pestaña Base de
// datos (solo lectura: el índice markdown y el JSON de tablas).

import { schemaRoot, readSchema, renderSchemaMarkdown, emptySchema, tableGroup, relationLabel } from '../lib/core.js';
import { sendJson } from '../lib/http.js';

function schemaView(cwd) {
  const schema = readSchema(cwd) ?? emptySchema();
  const relations = [];
  for (const table of schema.tables) {
    for (const column of table.columns) {
      const to = relationLabel(schema, column);
      if (to) relations.push({ from: `${table.name}.${column.name}`, to });
    }
  }
  return {
    root: schemaRoot(cwd),
    engine: schema.engine,
    updatedAt: schema.updatedAt,
    tables: schema.tables.map((table) => ({
      name: table.name,
      group: tableGroup(table.name),
      comment: table.comment ?? '',
      columns: table.columns.map((column) => ({
        name: column.name,
        type: column.type,
        pk: column.pk === true,
        nn: column.nn === true,
        unique: column.unique === true,
        fk: relationLabel(schema, column) || null,
      })),
    })),
    relations,
    markdown: schema.tables.length ? renderSchemaMarkdown(schema) : '',
  };
}

export function registerDbSchema(route, ctx) {
  route('GET', '/api/db-schema', ({ res }) => {
    sendJson(res, 200, schemaView(ctx.cwd));
  });
}
