import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { staticServerChip, screenshotsDir } from '../lib/core.js';
import { isInside, localOk, requireLocal, resolveDirOr400 } from '../lib/workspace.js';

const MAX_PREVIEW = 200 * 1024;
const IGNORED = new Set(['node_modules', '.git', '.tamnora', '.playwright-mcp', 'dist', '.cache']);

/** Resolve `?root` + `?path` into a confined filesystem target, or send an error. */
function resolveTarget(req, res, query, fallback, { allowAnyRoot }) {
  let root;
  if (allowAnyRoot) {
    root = resolveDirOr400(res, query.get('root'), fallback);
    if (!root) return null;
  } else {
    // Sin conexion local de verdad: root fijo al workspace, se ignora ?root.
    root = fallback;
  }
  const rel = String(query.get('path') ?? '').replace(/^[/\\]+/, '');
  const target = path.resolve(root, rel);
  if (!isInside(root, target)) {
    sendError(res, 400, 'La ruta queda fuera del workspace.');
    return null;
  }
  return { root, target };
}

const toPosix = (value) => value.split(path.sep).join('/');

export function registerFiles(route, ctx) {
  route('GET', '/api/files', ({ req, res, query }) => {
    const local = localOk(req);
    if (!local && !ctx.authEnabled) {
      return sendError(res, 403, 'Explorar archivos solo está disponible en conexiones locales.');
    }
    const resolved = resolveTarget(req, res, query, ctx.cwd, { allowAnyRoot: local });
    if (!resolved) return;

    let stat;
    try {
      stat = fs.statSync(resolved.target);
    } catch {
      return sendError(res, 404, 'La carpeta no existe.');
    }
    if (!stat.isDirectory()) return sendError(res, 400, 'No es una carpeta.');

    let dirents;
    try {
      dirents = fs.readdirSync(resolved.target, { withFileTypes: true });
    } catch (error) {
      return sendError(res, 500, error.message);
    }

    const entries = [];
    for (const dirent of dirents) {
      if (IGNORED.has(dirent.name)) continue;
      const full = path.join(resolved.target, dirent.name);
      let isDir = dirent.isDirectory();
      if (!isDir && dirent.isSymbolicLink()) {
        try {
          isDir = fs.statSync(full).isDirectory();
        } catch {
          isDir = false;
        }
      }
      let size = 0;
      if (!isDir) {
        try {
          size = fs.statSync(full).size;
        } catch {
          size = 0;
        }
      }
      entries.push({ name: dirent.name, type: isDir ? 'dir' : 'file', size });
    }
    entries.sort((a, b) =>
      a.type === b.type ? a.name.localeCompare(b.name, 'es') : a.type === 'dir' ? -1 : 1
    );

    sendJson(res, 200, { root: resolved.root, path: toPosix(path.relative(resolved.root, resolved.target)), entries });
  });

  route('GET', '/api/files/content', async ({ req, res, query }) => {
    const local = localOk(req);
    if (!local && !ctx.authEnabled) {
      return sendError(res, 403, 'Explorar archivos solo está disponible en conexiones locales.');
    }
    const resolved = resolveTarget(req, res, query, ctx.cwd, { allowAnyRoot: local });
    if (!resolved) return;

    let stat;
    try {
      stat = await fsp.stat(resolved.target);
    } catch {
      return sendError(res, 404, 'El archivo no existe.');
    }
    if (!stat.isFile()) return sendError(res, 400, 'No es un archivo.');
    if (stat.size > MAX_PREVIEW) {
      return sendError(res, 413, `Archivo demasiado grande (${stat.size} bytes; máximo ${MAX_PREVIEW}).`);
    }

    let buffer;
    try {
      buffer = await fsp.readFile(resolved.target);
    } catch (error) {
      return sendError(res, 500, error.message);
    }
    if (buffer.includes(0)) return sendError(res, 415, 'Vista previa no disponible para archivos binarios.');

    sendJson(res, 200, {
      path: toPosix(path.relative(resolved.root, resolved.target)),
      size: stat.size,
      content: buffer.toString('utf8'),
    });
  });

  route('POST', '/api/files/preview', async ({ req, res }) => {
    if (!requireLocal(req, res, 'La vista previa solo está disponible en conexiones locales.')) {
      return;
    }
    if (!ctx.procsEnabled) {
      return sendError(res, 403, 'Los procesos están deshabilitados (processes.enabled = false).');
    }
    const body = await readJson(req);
    const root = resolveDirOr400(res, body.root, ctx.cwd);
    if (!root) return;
    const rel = String(body.path ?? '').replace(/^[/\\]+/, '');
    const target = path.resolve(root, rel);
    if (!isInside(root, target)) return sendError(res, 400, 'La ruta queda fuera del workspace.');

    let proc = ctx.procs.list().find((p) => p.running && p.port && path.resolve(p.cwd) === root);
    if (!proc) {
      const chip = staticServerChip(root);
      try {
        proc = ctx.procs.start({ cwd: root, command: chip.command, args: chip.args, port: chip.port });
      } catch (error) {
        return sendError(res, 400, error.message);
      }
    }
    sendJson(res, 200, {
      url: `http://127.0.0.1:${proc.port}/${toPosix(path.relative(root, target))}`,
      port: proc.port,
    });
  });

  // Imagenes de la casa: capturas del tool `screenshot` e imagenes generadas
  // (`generate_image`). No viven en el workspace.
  route('GET', '/api/screenshots/:name', ({ req, res, params }) => {
    const local = localOk(req);
    if (!local && !ctx.authEnabled) {
      return sendError(res, 403, 'Las capturas solo están disponibles en conexiones locales.');
    }
    const name = String(params.name ?? '');
    const match = /^([a-z0-9][a-z0-9-]*)\.(png|jpe?g|webp|gif)$/i.exec(name);
    if (!match) return sendError(res, 400, 'Nombre de captura inválido.');
    const file = path.join(screenshotsDir(), name);
    let info;
    try {
      info = fs.statSync(file);
    } catch {
      return sendError(res, 404, 'La captura no existe.');
    }
    if (!info.isFile()) return sendError(res, 404, 'La captura no existe.');
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[
      match[2].toLowerCase()
    ];
    res.writeHead(200, { 'Content-Type': mime, 'Content-Length': info.size, 'Cache-Control': 'no-store' });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(file).pipe(res);
  });
}
