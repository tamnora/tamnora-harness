import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { isLoopback, rootDirs, listSubdirs, resolveExistingDir } from '../lib/workspace.js';

const INVALID_NAME = /[\\/:*?"<>|]/;

function validFolderName(name) {
  if (!name || name === '.' || name === '..' || INVALID_NAME.test(name)) return false;
  return [...name].every((char) => char.charCodeAt(0) >= 32);
}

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

  route('POST', '/api/folders', async ({ req, res }) => {
    if (!isLoopback(req.socket.localAddress)) {
      return sendError(res, 403, 'Crear carpetas solo está disponible en conexiones locales.');
    }
    const body = await readJson(req);
    const name = String(body.name ?? '').trim();
    if (!validFolderName(name)) {
      return sendError(res, 400, 'Nombre de carpeta inválido.');
    }

    if (!String(body.parent ?? '').trim()) {
      return sendError(res, 400, 'Elegí la carpeta contenedora primero.');
    }
    let parent;
    try {
      parent = resolveExistingDir(body.parent);
    } catch (error) {
      return sendError(res, 400, error.message);
    }

    const target = path.join(parent, name);
    try {
      await mkdir(target);
    } catch (error) {
      if (error.code === 'EEXIST') return sendError(res, 409, `Ya existe una carpeta "${name}" acá.`);
      return sendError(res, 400, `No se pudo crear la carpeta: ${error.message}`);
    }
    sendJson(res, 201, { path: target });
  });
}
