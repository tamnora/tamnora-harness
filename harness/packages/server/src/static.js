// Static file server for the built-in console (and any --static dir).
// Guards against path traversal and falls back to index.html.

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { createGzip } from 'node:zlib';
import { acceptsGzip } from './lib/http.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

// Solo lo que gana con gzip. PNG/JPG/WEBP/WOFF2 ya vienen comprimidos.
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt']);

/**
 * ETag barato y estable por archivo: tamano + mtime. El prefijo `W/` declara que
 * es un validador debil, que es lo correcto cuando se compara por metadatos y no
 * por contenido.
 */
function etagFor(info) {
  return `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
}

function noneMatch(header, etag) {
  const value = String(header ?? '').trim();
  if (!value) return false;
  return value.split(',').some((part) => {
    const tag = part.trim();
    if (tag === '*') return true;
    // Un `W/` de mas o de menos no cambia la comparacion: ambos son debiles.
    return tag.replace(/^W\//, '') === etag.replace(/^W\//, '');
  });
}

function notModifiedSince(header, mtimeMs) {
  const since = Date.parse(String(header ?? ''));
  if (Number.isNaN(since)) return false;
  // El header tiene precision de segundos.
  return Math.floor(mtimeMs / 1000) * 1000 <= since;
}

/** Build a `(req, res, pathname) => Promise<void>` static handler. */
export function createStaticHandler(rootDir) {
  const root = path.resolve(rootDir);

  return async function serveStatic(req, res, pathname) {
    const relative = decodeURIComponent(pathname).replace(/^\/+/, '');
    let file = path.resolve(root, relative || 'index.html');

    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('403');
      return;
    }

    let info = await stat(file).catch(() => null);
    if (info?.isDirectory()) {
      file = path.join(file, 'index.html');
      info = await stat(file).catch(() => null);
    }
    if (!info?.isFile()) {
      const index = path.join(root, 'index.html');
      const indexInfo = await stat(index).catch(() => null);
      if (indexInfo?.isFile()) {
        file = index;
        info = indexInfo;
      }
    }
    if (!info?.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404');
      return;
    }

    const ext = path.extname(file).toLowerCase();
    const contentType = MIME[ext] ?? 'application/octet-stream';
    const etag = etagFor(info);
    const lastModified = new Date(info.mtimeMs).toUTCString();
    const compressible = COMPRESSIBLE.has(ext);

    // `no-cache` no significa "no guardar": significa "revalidar antes de usar".
    // Con ETag eso se vuelve un 304 sin cuerpo en vez de bajar el archivo entero.
    const headers = {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
      ETag: etag,
      'Last-Modified': lastModified,
    };
    if (compressible) headers.Vary = 'Accept-Encoding';

    const fresh =
      noneMatch(req.headers['if-none-match'], etag) ||
      (!req.headers['if-none-match'] && notModifiedSince(req.headers['if-modified-since'], info.mtimeMs));

    if (fresh) {
      res.writeHead(304, headers);
      res.end();
      return;
    }

    if (compressible && acceptsGzip(req)) {
      headers['Content-Encoding'] = 'gzip';
      res.writeHead(200, headers);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = createReadStream(file);
      stream.on('error', () => res.destroy());
      stream.pipe(createGzip()).pipe(res);
      return;
    }

    headers['Content-Length'] = info.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  };
}
