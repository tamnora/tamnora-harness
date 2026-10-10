// Memoria durable del proyecto (`<cwd>/.tamnora/memory`). El agente la usa con la
// tool `memory`; la consola la lista, edita y borra desde la pestaña Memoria.

import {
  memoryRoot,
  isMemoryTopic,
  readMemoryIndex,
  listMemoryTopics,
  readMemoryTopic,
  writeMemory,
  deleteMemory,
  writeMemoryIndex,
} from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';

/** Acepta el slug o el nombre de archivo (`x` o `x.md`). */
function topicFile(name) {
  const raw = String(name ?? '');
  return /\.md$/i.test(raw) ? raw : `${raw}.md`;
}

function memoryView(cwd) {
  return {
    root: memoryRoot(cwd),
    index: readMemoryIndex(cwd),
    topics: listMemoryTopics(cwd),
  };
}

export function registerMemory(route, ctx) {
  route('GET', '/api/memory', ({ res }) => {
    sendJson(res, 200, memoryView(ctx.cwd));
  });

  route('PUT', '/api/memory', async ({ req, res }) => {
    const body = await readJson(req);
    await writeMemoryIndex(ctx.cwd, String(body.index ?? ''));
    sendJson(res, 200, memoryView(ctx.cwd));
  });

  route('GET', '/api/memory/:name', ({ res, params }) => {
    const topic = readMemoryTopic(ctx.cwd, topicFile(params.name));
    if (!topic) return sendError(res, 404, 'Memoria no encontrada.');
    sendJson(res, 200, { topic });
  });

  route('PUT', '/api/memory/:name', async ({ req, res, params }) => {
    const file = topicFile(params.name);
    if (!isMemoryTopic(file)) return sendError(res, 400, 'Nombre de memoria inválido.');
    const body = await readJson(req);
    const content = String(body.body ?? body.content ?? '').trim();
    if (!content) return sendError(res, 400, 'La memoria necesita contenido.');
    await writeMemory(ctx.cwd, {
      topic: file.replace(/\.md$/i, ''),
      title: body.title,
      content,
    });
    sendJson(res, 200, memoryView(ctx.cwd));
  });

  route('DELETE', '/api/memory/:name', async ({ res, params }) => {
    const removed = await deleteMemory(ctx.cwd, topicFile(params.name));
    if (!removed) return sendError(res, 404, 'Memoria no encontrada.');
    sendJson(res, 200, memoryView(ctx.cwd));
  });
}
