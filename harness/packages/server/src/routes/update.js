// Alerta de version nueva y actualizacion con un click desde la consola.
//
// `GET /api/update` es solo informacion (cacheada). `POST /api/update` es
// privilegiado: **solo loopback y sin tunel** (`requireLocal`), igual que
// shell/git/carpetas. El server responde y se apaga; un script detached espera
// su muerte, instala la version nueva y lo vuelve a levantar.

import { sendJson, sendError } from '../lib/http.js';
import { requireLocal } from '../lib/workspace.js';
import { checkUpdate, spawnSelfUpdate } from '../lib/update.js';

export function registerUpdate(route, ctx) {
  route('GET', '/api/update', async ({ res, query }) => {
    const force = query.get('force') === '1';
    sendJson(res, 200, await checkUpdate({ force }));
  });

  route('POST', '/api/update', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Actualizar solo esta permitido en la conexion local.')) return;

    const info = await checkUpdate({ force: true });
    if (!info.latest) return sendError(res, 502, info.error || 'No pude consultar la ultima version.');
    if (!info.updateAvailable) {
      return sendJson(res, 200, { ok: true, upToDate: true, current: info.current, latest: info.latest });
    }

    const spawnUpdater = ctx.spawnUpdater ?? spawnSelfUpdate;
    const started = spawnUpdater({
      pid: process.pid,
      port: ctx.serverInfo?.port,
      host: ctx.serverInfo?.host,
      cwd: ctx.cwd,
      target: info.latest,
    });
    if (!started.ok) return sendError(res, 500, started.error);

    sendJson(res, 202, { ok: true, updating: true, from: info.current, to: info.latest });
    // Soltar los archivos antes de que npm los reemplace.
    setTimeout(() => {
      Promise.resolve(ctx.shutdown?.()).catch(() => process.exit(0));
    }, 800);
  });
}
