import path from 'node:path';
import { sendJson, sendError } from '../lib/http.js';
import { isLoopback, rootDirs, listSubdirs, resolveExistingDir } from '../lib/workspace.js';

export function registerFolders(route) {
  route('GET', '/api/folders', ({ req, res, query }) => {
    if (!isLoopback(req.socket.localAddress)) {
      return sendError(res, 403, 'El navegador de carpetas solo está disponible en conexiones locales.');
    }

    const raw = String(query.get('path') ?? '').trim();
    const atRoot = !raw || raw === '/' || /^[A-Za-z]:?$/.test(raw);
    if (atRoot) {
      return sendJson(res, 200, {
        path: null,
        parent: null,
        dirs: rootDirs().map((drive) => ({ name: drive, path: drive })),
      });
    }

    let dir;
    try {
      dir = resolveExistingDir(raw);
    } catch (error) {
      return sendError(res, 400, error.message);
    }

    let dirs;
    try {
      dirs = listSubdirs(dir);
    } catch (error) {
      return sendError(res, 400, `No se pudo leer la carpeta: ${error.message}`);
    }

    const parent = path.dirname(dir);
    sendJson(res, 200, {
      path: dir,
      parent: parent === dir ? null : parent,
      dirs,
    });
  });
}
