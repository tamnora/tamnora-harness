// Small HTTP helpers: JSON bodies/responses and Server-Sent Events.

export function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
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
