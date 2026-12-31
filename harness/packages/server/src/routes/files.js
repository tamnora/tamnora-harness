import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { staticServerChip, screenshotsDir, printPdfFromHtml } from '../lib/core.js';
import { isInside, localOk, requireLocal, resolveDirOr400 } from '../lib/workspace.js';
import { createPreviewRoot, previewMime, previewRootFor } from '../lib/previewFiles.js';

const MAX_PREVIEW = 200 * 1024;
const MAX_UPLOAD = 25 * 1024 * 1024;
const IGNORED = new Set(['node_modules', '.git', '.tamnora', '.playwright-mcp', 'dist', '.cache']);
// Segmentos que la consola no crea, renombra ni borra: el repo y el estado del harness.
const PROTECTED = new Set(['.git', '.tamnora']);
const IMAGE_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  // El svg inline lleva CSP propia (ver /api/files/raw): un SVG servido como
  // documento podria ejecutar scripts en el origen del server.
  svg: 'image/svg+xml',
};
// Lo que se sirve **en linea** para verlo dentro de la consola: las imagenes y
// el pdf. El pdf lo dibuja el lector del navegador (Chrome no lo hace en un
// <iframe sandbox>, por eso el visor usa un marco propio sin sandbox); el pdf
// corre en el visor de PDF del navegador, que no ejecuta scripts en el origen
// del server, asi que no necesita la CSP del svg.
const INLINE_MIME = {
  ...IMAGE_MIME,
  pdf: 'application/pdf',
};
const DOWNLOAD_MIME = {
  ...IMAGE_MIME,
  svg: 'image/svg+xml',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  json: 'application/json',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  zip: 'application/zip',
};

/** Relativa valida para crear/renombrar/subir: sin NUL ni segmentos `.`/`..`/vacios. */
function validRel(rel) {
  const text = String(rel ?? '');
  if (!text || text.includes('\0')) return false;
  return text.split(/[\\/]/).every((seg) => seg && seg !== '.' && seg !== '..');
}

/** Ninguna mutacion toca el repo (.git) ni el estado del harness (.tamnora). */
function isProtected(rel) {
  return String(rel ?? '')
    .split(/[\\/]/)
    .some((seg) => PROTECTED.has(seg.toLowerCase()));
}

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

/** `root` + `path` de un body de mutacion, confinados al workspace. */
function resolveBodyTarget(res, body, fallback) {
  const root = resolveDirOr400(res, body?.root, fallback);
  if (!root) return null;
  const rel = String(body?.path ?? '').replace(/^[/\\]+/, '');
  if (!validRel(rel)) {
    sendError(res, 400, 'Ruta inválida.');
    return null;
  }
  const target = path.resolve(root, rel);
  if (!isInside(root, target)) {
    sendError(res, 400, 'La ruta queda fuera del workspace.');
    return null;
  }
  return { root, rel, target };
}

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

  // Carpetas del proyecto para el formulario de `/static-server`: todo el árbol
  // (menos node_modules/.git/dist...) recortado a 400 entradas.
  route('GET', '/api/files/dirs', ({ req, res, query }) => {
    const local = localOk(req);
    if (!local && !ctx.authEnabled) {
      return sendError(res, 403, 'Explorar archivos solo está disponible en conexiones locales.');
    }
    const root = resolveDirOr400(res, query.get('root'), ctx.cwd);
    if (!root) return;
    const dirs = [];
    const queue = [{ dir: root, rel: '' }];
    while (queue.length && dirs.length < 400) {
      const item = queue.shift();
      let dirents;
      try {
        dirents = fs.readdirSync(item.dir, { withFileTypes: true });
      } catch {
        continue;
      }
      dirents.sort((a, b) => a.name.localeCompare(b.name, 'es'));
      for (const dirent of dirents) {
        if (!dirent.isDirectory() || IGNORED.has(dirent.name)) continue;
        const rel = item.rel ? `${item.rel}/${dirent.name}` : dirent.name;
        dirs.push({ path: rel, name: dirent.name });
        if (dirs.length >= 400) break;
        queue.push({ dir: path.join(item.dir, dirent.name), rel });
      }
    }
    dirs.sort((a, b) => a.path.localeCompare(b.path, 'es'));
    sendJson(res, 200, { root, dirs });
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

    let buffer;
    try {
      // Un archivo grande se sirve **parcial** en vez de rechazarse: el explorador
      // puede leerlo (las primeras 200 KB) y la consola avisa que es un corte.
      const handle = await fsp.open(resolved.target, 'r');
      try {
        const size = Math.min(stat.size, MAX_PREVIEW);
        buffer = Buffer.alloc(size);
        await handle.read(buffer, 0, size, 0);
      } finally {
        await handle.close();
      }
    } catch (error) {
      return sendError(res, 500, error.message);
    }
    if (buffer.includes(0)) return sendError(res, 415, 'Vista previa no disponible para archivos binarios.');

    sendJson(res, 200, {
      path: toPosix(path.relative(resolved.root, resolved.target)),
      size: stat.size,
      truncated: stat.size > MAX_PREVIEW,
      content: buffer.toString('utf8'),
    });
  });

  // Vista previa de un archivo del workspace **sin dev server**: se abre una
  // raiz en memoria y el archivo se sirve bajo `/api/preview/:id/*`, asi las
  // rutas relativas del HTML (./styles.css, img/x.png) resuelven solas.
  route('POST', '/api/files/preview-inline', async ({ req, res }) => {
    if (!requireLocal(req, res, 'La vista previa solo está disponible en conexiones locales.')) return;
    const body = await readJson(req);
    const root = resolveDirOr400(res, body.root, ctx.cwd);
    if (!root) return;
    const rel = String(body.path ?? '').replace(/^[/\\]+/, '');
    const target = path.resolve(root, rel);
    if (!isInside(root, target)) return sendError(res, 400, 'La ruta queda fuera del workspace.');
    const id = createPreviewRoot(root);
    sendJson(res, 200, { url: `/api/preview/${id}/${toPosix(rel)}`, inline: true });
  });

  // La vista previa abierta exportada a un **PDF A4 de verdad**: la consola manda
  // el documento imprimible que ya arma para imprimir y el server lo imprime con
  // el Chrome/Edge headless. El HTML lleva su `<base href>`, asi que las imagenes
  // y los assets siguen resolviendose contra este server (con la cookie de la
  // request, para que funcionen tambien con login activo).
  route('POST', '/api/files/pdf', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Exportar a PDF solo está disponible en conexiones locales.')) return;
    const body = await readJson(req);
    const html = String(body.html ?? '');
    if (!html.trim()) return sendError(res, 400, 'Falta el documento a exportar.');
    let pdf;
    try {
      pdf = await printPdfFromHtml(html, { cookie: req.headers.cookie ?? '' });
    } catch (error) {
      return sendError(res, 500, `No se pudo generar el PDF: ${error.message}`);
    }
    const raw = String(body.name ?? '').replace(/[\r\n]+/g, ' ').trim() || 'documento';
    const name = raw.toLowerCase().endsWith('.pdf') ? raw : `${raw}.pdf`;
    // El `filename` del header va en ASCII; el nombre real (con acentos) viaja en
    // `filename*`, que es el que respetan los navegadores.
    const ascii = name.replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || 'documento.pdf';
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Length': pdf.length,
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'no-store',
    });
    res.end(pdf);
  });

  // Archivos de una vista previa abierta. `:id` ata la ruta a un root que ya se
  // autorizo: no acepta un `?root=` arbitrario.
  route('GET', '/api/preview/:id/*', ({ req, res, params }) => {
    if (!localOk(req) && !ctx.authEnabled) {
      return sendError(res, 403, 'La vista previa solo está disponible en conexiones locales.');
    }
    const root = previewRootFor(params.id);
    if (!root) return sendError(res, 404, 'La vista previa expiró: volvé a abrirla desde el visor.');
    let target = path.resolve(root, String(params.rest ?? ''));
    if (!isInside(root, target)) return sendError(res, 404, 'La ruta queda fuera del workspace.');

    let info;
    try {
      info = fs.statSync(target);
    } catch {
      return sendError(res, 404, 'El archivo no existe.');
    }
    if (info.isDirectory()) {
      target = path.join(target, 'index.html');
      if (!isInside(root, target)) return sendError(res, 404, 'La ruta queda fuera del workspace.');
      try {
        info = fs.statSync(target);
      } catch {
        return sendError(res, 404, 'La carpeta no tiene index.html.');
      }
    }
    if (!info.isFile()) return sendError(res, 404, 'No es un archivo.');

    res.writeHead(200, {
      'Content-Type': previewMime(target),
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
      // El documento vive en un origen opaco (sandbox): sin esto sus
      // `<script type="module">` y sus `fetch` fallan por CORS. `*` no lleva
      // credenciales, y el id aleatorio es lo unico que da acceso.
      'Access-Control-Allow-Origin': '*',
      // Sandbox del documento: aun abierto en una pestana, el HTML del proyecto
      // queda en un origen opaco y no puede leer cookies ni el almacenamiento de
      // la consola (el `<iframe>` del visor lleva el mismo sandbox).
      'Content-Security-Policy': 'sandbox allow-scripts allow-forms',
    });
    fs.createReadStream(target).pipe(res);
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

  // Archivo del workspace en crudo: inline si es imagen (para el chat), con
  // `download=1` como descarga para cualquier tipo (incluye svg/html, que como
  // documento renderizarian con el origen del server).
  route('GET', '/api/files/raw', ({ req, res, query }) => {
    const local = localOk(req);
    if (!local && !ctx.authEnabled) {
      return sendError(res, 403, 'Los archivos solo están disponibles en conexiones locales.');
    }
    const resolved = resolveTarget(req, res, query, ctx.cwd, { allowAnyRoot: local });
    if (!resolved) return;

    let info;
    try {
      info = fs.statSync(resolved.target);
    } catch {
      return sendError(res, 404, 'El archivo no existe.');
    }
    if (!info.isFile()) return sendError(res, 400, 'No es un archivo.');

    const ext = path.extname(resolved.target).slice(1).toLowerCase();
    const download = query.get('download') === '1';
    const inline = INLINE_MIME[ext];
    if (!inline && !download) {
      return sendError(res, 415, 'Solo las imágenes y los PDF se sirven en línea; pedí el archivo con download=1.');
    }
    const mime = DOWNLOAD_MIME[ext] ?? 'application/octet-stream';
    const headers = { 'Content-Type': mime, 'Content-Length': info.size, 'Cache-Control': 'no-store' };
    if (ext === 'svg') {
      // Un SVG abierto como documento puede llevar scripts: este CSP lo deja
      // inerte (además, como <img> nunca ejecuta scripts).
      headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    }
    if (!inline || download) {
      const fallback = path.basename(resolved.target).replace(/["\\\r\n]/g, '_');
      headers['Content-Disposition'] = `attachment; filename="${fallback}"`;
    } else if (ext === 'pdf') {
      // Sin nombre, el lector propone el de la URL (`/api/files/raw?...`).
      const name = path.basename(resolved.target).replace(/["\\\r\n]/g, '_');
      headers['Content-Disposition'] = `inline; filename="${name}"`;
    }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(resolved.target).pipe(res);
  });

  route('POST', '/api/files/create', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Crear archivos solo está disponible en conexiones locales.')) return;
    const body = await readJson(req);
    const resolved = resolveBodyTarget(res, body, ctx.cwd);
    if (!resolved) return;
    if (isProtected(resolved.rel)) return sendError(res, 403, 'No se puede crear nada dentro de .git o .tamnora.');
    if (fs.existsSync(resolved.target)) return sendError(res, 409, 'Ya existe un archivo o carpeta con ese nombre.');
    try {
      if (body.type === 'dir') await fsp.mkdir(resolved.target, { recursive: true });
      else await fsp.writeFile(resolved.target, String(body.content ?? ''), 'utf8');
    } catch (error) {
      return sendError(res, 400, error.message);
    }
    sendJson(res, 201, { path: toPosix(resolved.rel), type: body.type === 'dir' ? 'dir' : 'file' });
  });

  route('PUT', '/api/files/content', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Editar archivos solo está disponible en conexiones locales.')) return;
    const body = await readJson(req);
    const resolved = resolveBodyTarget(res, body, ctx.cwd);
    if (!resolved) return;
    if (isProtected(resolved.rel)) return sendError(res, 403, 'No se puede editar dentro de .git o .tamnora.');
    let stat;
    try {
      stat = fs.statSync(resolved.target);
    } catch {
      return sendError(res, 404, 'El archivo no existe.');
    }
    if (!stat.isFile()) return sendError(res, 400, 'No es un archivo.');
    const content = String(body.content ?? '');
    try {
      await fsp.writeFile(resolved.target, content, 'utf8');
    } catch (error) {
      return sendError(res, 500, error.message);
    }
    sendJson(res, 200, { path: toPosix(resolved.rel), size: Buffer.byteLength(content) });
  });

  route('POST', '/api/files/rename', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Renombrar archivos solo está disponible en conexiones locales.')) return;
    const body = await readJson(req);
    const resolved = resolveBodyTarget(res, body, ctx.cwd);
    if (!resolved) return;
    const name = String(body.name ?? '');
    if (!validRel(name) || /[/\\]/.test(name)) return sendError(res, 400, 'Nombre inválido.');
    const relDest = path.join(path.dirname(resolved.rel), name);
    if (isProtected(resolved.rel) || isProtected(relDest)) {
      return sendError(res, 403, 'No se puede renombrar .git o .tamnora.');
    }
    const dest = path.join(path.dirname(resolved.target), name);
    if (!isInside(resolved.root, dest)) return sendError(res, 400, 'La ruta queda fuera del workspace.');
    if (!fs.existsSync(resolved.target)) return sendError(res, 404, 'El archivo no existe.');
    if (fs.existsSync(dest)) return sendError(res, 409, 'Ya existe algo con ese nombre.');
    try {
      await fsp.rename(resolved.target, dest);
    } catch (error) {
      return sendError(res, 500, error.message);
    }
    sendJson(res, 200, { path: toPosix(relDest) });
  });

  route('DELETE', '/api/files', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Borrar archivos solo está disponible en conexiones locales.')) return;
    const body = await readJson(req);
    const resolved = resolveBodyTarget(res, body, ctx.cwd);
    if (!resolved) return;
    if (isProtected(resolved.rel)) return sendError(res, 403, 'No se puede borrar .git o .tamnora.');
    if (!fs.existsSync(resolved.target)) return sendError(res, 404, 'El archivo no existe.');
    try {
      await fsp.rm(resolved.target, { recursive: true });
    } catch (error) {
      return sendError(res, 500, error.message);
    }
    sendJson(res, 200, { deleted: toPosix(resolved.rel) });
  });

  route('POST', '/api/files/upload', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Subir archivos solo está disponible en conexiones locales.')) return;
    const body = await readJson(req, { limit: MAX_UPLOAD * 2 });
    const resolved = resolveBodyTarget(res, body, ctx.cwd);
    if (!resolved) return;
    if (isProtected(resolved.rel)) return sendError(res, 403, 'No se puede subir nada dentro de .git o .tamnora.');
    const data = String(body.data ?? '');
    if (!data || !/^[a-z0-9+/=\s]+$/i.test(data)) return sendError(res, 400, 'Falta "data" (archivo en base64).');
    if (Math.floor((data.length * 3) / 4) > MAX_UPLOAD) {
      return sendError(res, 413, `Archivo demasiado grande (máximo ${MAX_UPLOAD} bytes).`);
    }
    if (fs.existsSync(resolved.target) && !body.overwrite) {
      return sendError(res, 409, 'Ya existe un archivo con ese nombre.');
    }
    const buffer = Buffer.from(data, 'base64');
    try {
      // La carpeta destino puede no existir todavia: el chat sube los adjuntos a
      // `adjuntos/`, que se crea ahi mismo en la primera subida.
      await fsp.mkdir(path.dirname(resolved.target), { recursive: true });
      await fsp.writeFile(resolved.target, buffer);
    } catch (error) {
      return sendError(res, 500, error.message);
    }
    sendJson(res, 201, { path: toPosix(resolved.rel), size: buffer.length });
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
