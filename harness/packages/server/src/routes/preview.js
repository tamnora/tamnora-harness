import { startTunnel } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';

/**
 * Preview de un dev server para acceso remoto: abre un tunel aparte al puerto
 * del proceso (asi el celular puede embeber la app aunque este detras del
 * tunel del harness). Devuelve `{ close }` para liberar el tunel al apagar.
 */
export function registerPreview(route, ctx) {
  let tunnel = null;

  route('GET', '/api/preview', ({ res }) => {
    sendJson(res, 200, { tunnel: tunnel ? { url: tunnel.url, port: tunnel.port } : null });
  });

  route('POST', '/api/preview/tunnel', async ({ req, res }) => {
    const body = await readJson(req);
    const port = Number(body.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return sendError(res, 400, 'Puerto inválido.');
    if (tunnel) {
      try {
        tunnel.stop?.();
      } catch {
        // ignore
      }
      tunnel = null;
    }
    const provider = ctx.config.preview?.provider || 'tunnelmole';
    try {
      const started = await startTunnel(port, provider);
      tunnel = { url: started.url, port, stop: started.stop };
      sendJson(res, 200, { tunnel: { url: tunnel.url, port } });
    } catch (error) {
      sendError(res, 502, `No se pudo abrir el túnel: ${error.message}`);
    }
  });

  route('DELETE', '/api/preview/tunnel', ({ res }) => {
    try {
      tunnel?.stop?.();
    } catch {
      // ignore
    }
    tunnel = null;
    sendJson(res, 200, { ok: true });
  });

  return {
    close() {
      try {
        tunnel?.stop?.();
      } catch {
        // ignore
      }
      tunnel = null;
    },
  };
}
