import fs from 'node:fs';
import path from 'node:path';
import { sendError } from './http.js';
import { tunnelState } from './core.js';

/** True for 127.x / ::1 / ::ffff:127.x addresses. */
export function isLoopback(address) {
  const addr = String(address ?? '');
  return addr === '::1' || addr === '0:0:0:0:0:0:0:1' || addr.startsWith('127.') || addr === '::ffff:127.0.0.1';
}

/**
 * "Local de verdad": el par TCP es loopback (remoteAddress, no localAddress:
 * esa es la direccion donde bindea el server, siempre 127.0.0.1) y no hay un
 * tunel publico activo. Con el tunel abierto las peticiones remotas TAMBIEN
 * llegan desde loopback (el cliente del tunel corre en la misma maquina), asi
 * que la ausencia de tunel es parte del check.
 */
export function localOk(req) {
  return isLoopback(req?.socket?.remoteAddress) && !tunnelState();
}

/** `localOk` o 403. Devuelve true si la request puede seguir. */
export function requireLocal(req, res, mensaje = 'Solo disponible en conexiones locales.') {
  if (localOk(req)) return true;
  sendError(res, 403, tunnelState() ? `${mensaje} Hay un túnel público activo.` : mensaje);
  return false;
}

/** Filesystem roots (drive letters on Windows, `/` elsewhere). */
export function rootDirs() {
  if (process.platform !== 'win32') return ['/'];
  const roots = [];
  for (let code = 65; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.statSync(drive).isDirectory()) roots.push(drive);
    } catch {
      // unit not present
    }
  }
  return roots;
}

/**
 * Resolve a user-supplied workspace directory: must be an absolute (or
 * resolvable) path to an existing directory.
 */
export function resolveExistingDir(input) {
  const raw = String(input ?? '').trim();
  if (!raw) throw new Error('Falta la carpeta de trabajo.');
  const target = path.resolve(raw);
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    throw new Error(`La carpeta no existe: "${target}"`);
  }
  if (!stat.isDirectory()) throw new Error(`No es una carpeta: "${target}"`);
  return target;
}

/** `resolveExistingDir` con 400 en vez de throw (patron comun en las routes). */
export function resolveDirOr400(res, raw, fallback) {
  try {
    return resolveExistingDir(raw || fallback);
  } catch (error) {
    sendError(res, 400, error.message);
    return null;
  }
}

/** True si `target` es `root` o vive dentro de el (sin salirse por `..`). */
export function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Workspace for an HTTP request: the requested `cwd` (loopback-only) or the
 * server's default. Throws on invalid input.
 */
export function workspaceForRequest({ req, raw, fallback }) {
  const value = String(raw ?? '').trim();
  if (!value) return fallback;
  if (!localOk(req)) {
    throw new Error('Cambiar la carpeta de trabajo solo está permitido en conexiones locales.');
  }
  return resolveExistingDir(value);
}

/** List the subdirectories of a directory, sorted by name. */
export function listSubdirs(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const dirs = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    let isDir = entry.isDirectory();
    if (!isDir && entry.isSymbolicLink()) {
      try {
        isDir = fs.statSync(full).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (isDir) dirs.push({ name: entry.name, path: full });
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return dirs;
}
