// Esquema de la base del proyecto (`<cwd>/.tamnora/db-schema`). Lo escribe el
// agente con la tool `db_schema`; la consola lo muestra en la pestaña Base de
// datos y guarda las posiciones del canvas con `PUT /api/db-schema/layout`.

import {
  schemaRoot,
  readSchema,
  writeSchema,
  renderSchemaMarkdown,
  emptySchema,
  tableGroup,
  relationLabel,
  moveTable,
  autoLayoutSchema,
  LAYOUT,
} from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { resolveDirOr400 } from '../lib/workspace.js';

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
    layout: LAYOUT,
    tables: schema.tables.map((table) => ({
      name: table.name,
      group: tableGroup(table.name),
      comment: table.comment ?? '',
      x: table.x ?? 0,
      y: table.y ?? 0,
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
  // `?cwd=` es el proyecto de la sesion: el esquema vive en su `.tamnora/`.
  route('GET', '/api/db-schema', ({ res, query }) => {
    const cwd = resolveDirOr400(res, query.get('cwd'), ctx.cwd);
    if (!cwd) return;
    sendJson(res, 200, schemaView(cwd));
  });

  // Posiciones del canvas: `{ positions: [{ table, x, y }] }` para el arrastre,
  // o `{ auto: true }` para reubicar todo con el layout por grupos.
  route('PUT', '/api/db-schema/layout', async ({ req, res }) => {
    const body = await readJson(req);
    const cwd = resolveDirOr400(res, body.cwd, ctx.cwd);
    if (!cwd) return;
    const schema = readSchema(cwd);
    if (!schema || !schema.tables.length) return sendError(res, 404, 'No hay un esquema guardado.');

    if (body.auto === true) {
      const moved = autoLayoutSchema(schema, { columns: Number(body.columns) || LAYOUT.columns });
      await writeSchema(cwd, schema);
      return sendJson(res, 200, { moved, view: schemaView(cwd) });
    }

    const positions = Array.isArray(body.positions) ? body.positions : [];
    if (!positions.length) return sendError(res, 400, 'Pasá "positions" o "auto: true".');
    if (positions.length > 500) return sendError(res, 400, 'Demasiadas posiciones en un solo pedido.');
    const moved = [];
    try {
      for (const position of positions) {
        moved.push(moveTable(schema, position ?? {}));
      }
    } catch (error) {
      return sendError(res, 400, error.message);
    }
    await writeSchema(cwd, schema);
    sendJson(res, 200, { moved, view: schemaView(cwd) });
  });
}
