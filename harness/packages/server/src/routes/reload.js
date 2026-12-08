// Recargas operativas desde la consola: reiniciar el server y (re)abrir el
// puente remoto (tailscale). Son privilegiadas, igual que update/shell/git:
// solo conexion local. En ambos casos la respuesta vuelve rapido y la accion
// corre aparte (script detached / `tailscale serve --bg`).
import { sendJson, sendError } from '../lib/http.js';
import { requireLocal } from '../lib/workspace.js';
import { spawnRestart, restartArgv } from '../lib/restart.js';
import { startTailscaleServe, stopTailscaleServe } from '../lib/core.js';

export function registerReload(route, ctx) {
  route('POST', '/api/server/restart', ({ req, res }) => {
    if (!requireLocal(req, res, 'Reiniciar el servidor solo esta permitido en la conexion local.')) return;

    const spawnRestarter = ctx.spawnRestarter ?? spawnRestart;
    const started = spawnRestarter({
      pid: process.pid,
      // Reiniciar no abre el navegador: `--web` es del arranque.
      argv: restartArgv(process.argv.slice(1)),
    });
    if (!started.ok) return sendError(res, 500, started.error);

    sendJson(res, 202, { ok: true, restarting: true });
    // Soltar el puerto antes de que el server nuevo intente entrar.
    setTimeout(() => {
      Promise.resolve(ctx.shutdown?.()).catch(() => process.exit(0));
    }, 800);
  });

  route('POST', '/api/bridge/reload', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Abrir el puente solo esta permitido en la conexion local.')) return;

    const port = ctx.serverInfo?.port;
    if (!port) return sendError(res, 500, 'No se en que puerto corre el server.');

    // Reinicio puntual: apagar el handler de la consola (443) y volver a
    // publicarlo. Un `serve reset` borraria tambien el preview en 8443.
    const stop = ctx.tunnelStop ?? stopTailscaleServe;
    const start = ctx.tunnelStart ?? startTailscaleServe;
    try {
      await stop().catch(() => {});
      const tun = await start(port);
      sendJson(res, 200, { ok: true, url: tun.url, provider: tun.provider ?? 'tailscale' });
    } catch (error) {
      sendError(res, 502, String(error?.message ?? error));
    }
  });
}
