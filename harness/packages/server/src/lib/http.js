// Small HTTP helpers: JSON bodies/responses and Server-Sent Events.

import { gzipSync } from 'node:zlib';

// Por debajo de esto el gzip agrega cabeceras y CPU sin ahorrar bytes.
const GZIP_MIN_BYTES = 1024;

/**
 * Si el cliente acepta gzip. `q=0` lo prohibe explicitamente, y algunos proxies
 * lo mandan asi; tratarlo como "no" evita responder con algo que van a rechazar.
 */
export function acceptsGzip(req) {
  const header = String(req?.headers?.['accept-encoding'] ?? '');
  if (!/\bgzip\b/i.test(header)) return false;
  return !/\bgzip\s*;\s*q=0(?:\.0+)?\s*(?:,|$)/i.test(header);
}

export function sendJson(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    // El cuerpo cambia segun lo que el cliente acepte: sin esto un cache
    // intermedio puede servir el gzip a quien no lo pidio.
    Vary: 'Accept-Encoding',
  };
  // `res.req` evita cambiar la firma de sendJson en sus muchos llamadores.
  if (payload.length >= GZIP_MIN_BYTES && acceptsGzip(res.req)) {
    const packed = gzipSync(payload);
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = packed.length;
    res.writeHead(status, headers);
    res.end(packed);
    return;
  }
  headers['Content-Length'] = payload.length;
  res.writeHead(status, headers);
  res.end(payload);
}

export function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

/** Read and parse a JSON request body (with a size cap). */
export async function readJson(req, { limit = 8 * 1024 * 1024 } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('El cuerpo de la petición es demasiado grande.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('JSON inválido en el cuerpo de la petición.');
  }
}

/**
 * Start an SSE response and return helpers to emit events.
 * Sends heartbeat comments so proxies/timeouts do not close the stream.
 */
export function openSse(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  let closed = false;
  const heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded) res.write(': ping\n\n');
  }, 15000);
  heartbeat.unref?.();
  req.on('close', () => {
    closed = true;
    clearInterval(heartbeat);
  });

  return {
    event(name, data, id) {
      if (closed || res.writableEnded) return;
      const cursor = id === undefined || id === null ? '' : `id: ${id}\n`;
      res.write(`${cursor}event: ${name}\ndata: ${JSON.stringify(data ?? {})}\n\n`);
    },
    comment(text) {
      if (closed || res.writableEnded) return;
      res.write(`: ${text}\n\n`);
    },
    close() {
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    },
    get closed() {
      return closed || res.writableEnded;
    },
  };
}
