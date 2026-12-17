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
import { resolveDirOr400 } from '../lib/workspace.js';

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
  // `?cwd=` es el proyecto de la sesion: la memoria vive en su `.tamnora/`.
  const dir = (res, query) => resolveDirOr400(res, query.get('cwd'), ctx.cwd);

  route('GET', '/api/memory', ({ res, query }) => {
    const cwd = dir(res, query);
    if (!cwd) return;
    sendJson(res, 200, memoryView(cwd));
  });

  route('PUT', '/api/memory', async ({ req, res, query }) => {
    const cwd = dir(res, query);
    if (!cwd) return;
    const body = await readJson(req);
    await writeMemoryIndex(cwd, String(body.index ?? ''));
    sendJson(res, 200, memoryView(cwd));
  });

  route('GET', '/api/memory/:name', ({ res, params, query }) => {
    const cwd = dir(res, query);
    if (!cwd) return;
    const topic = readMemoryTopic(cwd, topicFile(params.name));
    if (!topic) return sendError(res, 404, 'Memoria no encontrada.');
    sendJson(res, 200, { topic });
  });

  route('PUT', '/api/memory/:name', async ({ req, res, params, query }) => {
    const cwd = dir(res, query);
    if (!cwd) return;
    const file = topicFile(params.name);
    if (!isMemoryTopic(file)) return sendError(res, 400, 'Nombre de memoria inválido.');
    const body = await readJson(req);
    const content = String(body.body ?? body.content ?? '').trim();
    if (!content) return sendError(res, 400, 'La memoria necesita contenido.');
    await writeMemory(cwd, {
      topic: file.replace(/\.md$/i, ''),
      title: body.title,
      content,
    });
    sendJson(res, 200, memoryView(cwd));
  });

  route('DELETE', '/api/memory/:name', async ({ res, params, query }) => {
    const cwd = dir(res, query);
    if (!cwd) return;
    const removed = await deleteMemory(cwd, topicFile(params.name));
    if (!removed) return sendError(res, 404, 'Memoria no encontrada.');
    sendJson(res, 200, memoryView(cwd));
  });
}
