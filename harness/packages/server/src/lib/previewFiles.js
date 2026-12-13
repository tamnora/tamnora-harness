// Vista previa de los archivos del workspace servida por el propio server.
//
// Antes, mirar un `index.html` suelto arrancaba un sitio estatico en procs (puerto
// 8080). Para un archivo es desproporcionado: aca se abre un "root" de vista
// previa en memoria (`POST /api/files/preview-inline`) y las rutas relativas del
// HTML se sirven bajo el mismo prefijo (`GET /api/preview/:id/*`), sin procesos.
//
// El id es aleatorio y vence: la ruta de assets no acepta un root cualquiera del
// cliente, solo los que ya se abrieron desde la consola.
import { randomBytes } from 'node:crypto';
import path from 'node:path';

const TTL_MS = 30 * 60 * 1000;

/** id -> { root, at } */
const roots = new Map();

function prune(now) {
  for (const [id, entry] of roots) {
    if (now - entry.at > TTL_MS) roots.delete(id);
  }
}

/** Registra `root` como raiz de vista previa y devuelve su id. */
export function createPreviewRoot(root, { now = Date.now() } = {}) {
  prune(now);
  const id = randomBytes(9).toString('base64url');
  roots.set(id, { root: path.resolve(root), at: now });
  return id;
}

/** La raiz de ese id, o null si no existe o vencio. Renueva el vencimiento. */
export function previewRootFor(id, { now = Date.now() } = {}) {
  prune(now);
  const entry = roots.get(String(id ?? ''));
  if (!entry) return null;
  entry.at = now;
  return entry.root;
}

/** Solo para tests: olvida las raices registradas. */
export function resetPreviewRoots() {
  roots.clear();
}

const MIME = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  cjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  wasm: 'application/wasm',
};

/** Content-Type por extension (octet-stream si no la conocemos). */
export function previewMime(file) {
  const ext = path.extname(String(file ?? '')).slice(1).toLowerCase();
  return MIME[ext] ?? 'application/octet-stream';
}
