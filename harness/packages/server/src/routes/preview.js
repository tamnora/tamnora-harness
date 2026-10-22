import { startTunnel } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { requireLocal, localOk } from '../lib/workspace.js';

/**
 * Preview de un dev server para acceso remoto. Con `tailscale` publica el puerto
 * en el tailnet (`tailscale serve --https=8443`, privado); con `tunnelmole` abre
 * un tunel publico. El estado vive en memoria y se expone en `GET /api/preview`
 * para que el cliente lo recupere tras una recarga. Devuelve `{ close }` para
 * liberar el tunel al apagar.
 */
export function registerPreview(route, ctx) {
  let tunnel = null;

  const view = (t) => (t ? { url: t.url, port: t.port, provider: t.provider } : null);

  const stopCurrent = () => {
    try {
      tunnel?.stop?.();
    } catch {
      // ignore
    }
    tunnel = null;
  };

  route('GET', '/api/preview', ({ res }) => {
    sendJson(res, 200, { tunnel: view(tunnel) });
  });

  route('POST', '/api/preview/tunnel', async ({ req, res }) => {
    if (!ctx.authEnabled && !requireLocal(req, res, 'Abrir túneles solo está disponible en conexiones locales.')) {
      return;
    }
    const body = await readJson(req);
    const port = Number(body.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return sendError(res, 400, 'Puerto inválido.');
    // Remoto autenticado: solo puertos de procesos que el server ya corre.
    if (ctx.authEnabled && !localOk(req)) {
      const known = ctx.procs?.list?.().some((proc) => proc.running && proc.port === port);
      if (!known) return sendError(res, 403, 'Solo podés exponer puertos de procesos activos.');
    }

    const preview = ctx.config.preview || {};
    const provider = String(body.provider || preview.provider || 'tailscale').toLowerCase();
    const httpsPort = Number(preview.tailscalePort) || 8443;

    stopCurrent();
    let started;
    try {
      started = await startTunnel(port, provider, { preview: true, httpsPort });
    } catch (error) {
      // El fallback a tunnelmole es un tunel PUBLICO: solo con consentimiento
      // explicito (`allowPublic` o `preview.fallback: true`). Quien pidio un
      // tunel privado no puede quedar expuesto sin saberlo.
      const allowPublic = body.allowPublic === true || preview.fallback === true;
      if (provider !== 'tunnelmole' && allowPublic) {
        try {
          started = await startTunnel(port, 'tunnelmole');
        } catch (fallbackError) {
          return sendError(res, 502, `No se pudo abrir el túnel: ${fallbackError.message}`);
        }
      } else {
        return sendError(
          res,
          502,
          `No se pudo abrir el túnel: ${error.message}. Si querés exponerlo con tunnelmole (público), reintentá con ese proveedor.`
        );
      }
    }
    tunnel = { url: started.url, port, provider: started.provider, stop: started.stop };
    sendJson(res, 200, { tunnel: view(tunnel) });
  });

  route('DELETE', '/api/preview/tunnel', ({ req, res }) => {
    if (!ctx.authEnabled && !requireLocal(req, res, 'Cerrar túneles solo está disponible en conexiones locales.')) {
      return;
    }
    stopCurrent();
    sendJson(res, 200, { ok: true });
  });

  return {
    close() {
      stopCurrent();
    },
  };
}
