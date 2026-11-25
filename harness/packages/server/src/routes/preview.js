import { readFileSync, writeFileSync } from 'node:fs';
import {
  ensureHome,
  homePath,
  probeLocalPort,
  serveStatus,
  startTunnel,
  stopTailscalePreview,
} from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { requireLocal, localOk } from '../lib/workspace.js';

/**
 * Preview de dev servers para acceso remoto: publica el puerto en el tailnet
 * (`tailscale serve --https=<puerto>`). Se pueden tener **varios** a la vez, uno
 * por puerto local, cada uno en un puerto HTTPS distinto del pool (`8443`,
 * `10000`; 443 queda para el bridge de la consola).
 *
 * El estado vive en memoria y en `<casa>/previews.json`: al arrancar se
 * reconcilia contra `tailscale serve status`, porque los handlers de tailscale
 * **sobreviven** al server y sin esto quedaban huerfanos (la consola ya no los
 * veia ni podia cerrarlos).
 */
export function registerPreview(route, ctx) {
  const tunnels = new Map(); // puerto local -> tunel
  let adopted = null;

  const view = (t) => (t ? { url: t.url, port: t.port, httpsPort: t.httpsPort ?? null, provider: t.provider } : null);
  const views = () => [...tunnels.values()].map(view);

  const statePath = () => homePath('previews.json');

  const save = () => {
    const list = views().filter((t) => t.provider === 'tailscale');
    try {
      ensureHome();
      writeFileSync(statePath(), JSON.stringify(list));
    } catch {
      // la persistencia es una comodidad: si falla, los tuneles siguen en memoria
    }
  };

  const stopOne = (tunnel) => {
    try {
      tunnel?.stop?.();
    } catch {
      // ignore
    }
  };

  /**
   * Se queda con los tuneles guardados que tailscale sigue sirviendo y descarta
   * los que ya no existen (server reiniciado, `serve off` a mano, etc.).
   */
  const adoptSaved = async () => {
    let saved;
    try {
      saved = JSON.parse(readFileSync(statePath(), 'utf8'));
    } catch {
      return;
    }
    if (!Array.isArray(saved) || !saved.length) return;
    let handlers;
    try {
      handlers = await (ctx.serveStatus ?? serveStatus)();
    } catch {
      // sin tailscale no se puede verificar: se deja el archivo como esta
      return;
    }
    for (const entry of saved) {
      const port = Number(entry?.port);
      const httpsPort = Number(entry?.httpsPort);
      if (!Number.isInteger(port) || !Number.isInteger(httpsPort) || tunnels.has(port)) continue;
      const alive = handlers.some((h) => h.httpsPort === httpsPort && h.backendPort === port);
      if (!alive) continue;
      tunnels.set(port, {
        url: entry.url || '',
        port,
        httpsPort,
        provider: 'tailscale',
        stop: () => stopTailscalePreview(httpsPort).catch(() => {}),
      });
    }
    save();
  };

  const ensureAdopted = () => (adopted ??= adoptSaved());

  route('GET', '/api/preview', async ({ res }) => {
    await ensureAdopted();
    const all = views();
    sendJson(res, 200, { tunnels: all, tunnel: all[0] ?? null });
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

    await ensureAdopted();
    // Idempotente: volver a pedir el mismo puerto devuelve el tunel que ya existe
    // (antes abria otro y pisaba el anterior).
    const existing = tunnels.get(port);
    if (existing) return sendJson(res, 200, { tunnel: view(existing), tunnels: views() });

    const preview = ctx.config.preview || {};
    const provider = String(body.provider || preview.provider || 'tailscale').toLowerCase();
    const pool = previewHttpsPorts(ctx.config);
    const taken = [];
    if (provider === 'tailscale') {
      try {
        taken.push(...(await (ctx.serveStatus ?? serveStatus)()).map((h) => h.httpsPort));
      } catch {
        // tailscale no responde: se intenta igual y el error real sale del start
      }
      // `tailscale serve` solo proxya http://127.0.0.1: sin esto un dev server en
      // ::1 o en la IP de la LAN publicaba un tunel que daba 502 al navegar.
      const probe = await (ctx.probePort ?? probeLocalPort)(port);
      if (!probe.listening) return sendError(res, 502, noListenerMessage(port, probe));
    }

    const used = [...tunnels.values()].map((t) => t.httpsPort).filter(Boolean);
    const httpsPort = pickHttpsPort(pool, used, taken);
    if (provider === 'tailscale' && !httpsPort) {
      return sendError(
        res,
        409,
        `No quedan puertos HTTPS libres para exponer (en uso: ${used.join(', ')}). Cerrá un túnel y volvé a intentar.`
      );
    }

    let started;
    try {
      started = await (ctx.startPreviewTunnel ?? startTunnel)(port, provider, { preview: true, httpsPort });
    } catch (error) {
      return sendError(res, 502, `No se pudo abrir el túnel: ${error.message}`);
    }
    tunnels.set(port, {
      url: started.url,
      port,
      httpsPort: provider === 'tailscale' ? httpsPort : null,
      provider: started.provider,
      stop: started.stop,
    });
    save();
    sendJson(res, 200, { tunnel: view(tunnels.get(port)), tunnels: views() });
  });

  route('DELETE', '/api/preview/tunnel', async ({ req, res, query }) => {
    if (!ctx.authEnabled && !requireLocal(req, res, 'Cerrar túneles solo está disponible en conexiones locales.')) {
      return;
    }
    await ensureAdopted();
    const raw = String(query?.get('port') ?? '').trim();
    if (!raw) {
      for (const tunnel of tunnels.values()) stopOne(tunnel);
      tunnels.clear();
      save();
      return sendJson(res, 200, { ok: true, tunnels: [] });
    }
    const port = Number(raw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return sendError(res, 400, 'Puerto inválido.');
    const tunnel = tunnels.get(port);
    if (!tunnel) return sendError(res, 404, 'No hay un túnel abierto para ese puerto.');
    stopOne(tunnel);
    tunnels.delete(port);
    save();
    sendJson(res, 200, { ok: true, tunnels: views() });
  });

  return {
    close() {
      for (const tunnel of tunnels.values()) stopOne(tunnel);
      tunnels.clear();
    },
  };
}

/** 443 es del bridge de la consola: nunca se usa para preview. */
const RESERVED_HTTPS = 443;

/**
 * Pool de puertos HTTPS para preview: `preview.tailscalePorts` o, si no esta,
 * `preview.tailscalePort`. Sin 443 y sin repetidos.
 */
export function previewHttpsPorts(config = {}) {
  const preview = config.preview || {};
  const raw =
    Array.isArray(preview.tailscalePorts) && preview.tailscalePorts.length
      ? preview.tailscalePorts
      : [preview.tailscalePort];
  const ports = [];
  for (const value of raw) {
    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (port === RESERVED_HTTPS || ports.includes(port)) continue;
    ports.push(port);
  }
  return ports.length ? ports : [8443, 10000];
}

/** Primer puerto del pool que no este usado por un tunel ni ocupado en tailscale. */
export function pickHttpsPort(pool, used = [], taken = []) {
  return pool.find((port) => !used.includes(port) && !taken.includes(port)) ?? 0;
}

function noListenerMessage(port, probe) {
  const head =
    probe.code === 'ETIMEDOUT'
      ? `El puerto ${port} no respondió a tiempo en 127.0.0.1.`
      : `En el puerto ${port} no hay nada escuchando en 127.0.0.1.`;
  return (
    `${head} \`tailscale serve\` solo publica backends de loopback, asi que si el dev server escucha en ::1 ` +
    'o en la IP de la LAN, arrancalo en 127.0.0.1 (p. ej. `npm run dev -- --host 127.0.0.1`) y volvé a intentar.'
  );
}
