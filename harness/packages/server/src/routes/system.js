// Acciones sobre la maquina: apagar/reiniciar y el arranque automatico del
// server. Las dos son privilegiadas (apagan la maquina o tocan el Startup del
// usuario), asi que solo se aceptan por **loopback**; el CSRF ya lo cubre la
// guarda global de mutaciones.
import { readJson, sendJson, sendError } from '../lib/http.js';
import { requireLocal } from '../lib/workspace.js';
import { autostartStatus, runAutostart } from '../lib/autostart.js';
import { POWER_ACTIONS, spawnPower } from '../lib/power.js';

export function registerSystem(route, ctx) {
  route('POST', '/api/power', async ({ req, res }) => {
    if (!requireLocal(req, res, 'Apagar o reiniciar solo esta permitido en la conexion local.')) return;
    const body = await readJson(req).catch(() => ({}));
    const action = String(body?.action ?? '');
    if (!POWER_ACTIONS.includes(action)) {
      return sendError(res, 400, `accion invalida: "${action}" (usá "restart" o "shutdown").`);
    }
    const power = ctx.spawnPower ?? spawnPower;
    const started = power({ action });
    if (!started.ok) return sendError(res, 500, started.error);
    sendJson(res, 202, { ok: true, action, command: started.command ?? null });
  });

  route('GET', '/api/autostart', ({ res }) => {
    sendJson(res, 200, autostartStatus());
  });

  route('POST', '/api/autostart', async ({ req, res }) => {
    if (!requireLocal(req, res, 'El arranque automatico solo se cambia en la conexion local.')) return;
    const body = await readJson(req).catch(() => ({}));
    const action = String(body?.action ?? '');
    if (action !== 'install' && action !== 'remove') {
      return sendError(res, 400, `accion invalida: "${action}" (usá "install" o "remove").`);
    }
    const run = ctx.runAutostart ?? runAutostart;
    const out = await run(action);
    if (!out.ok) return sendError(res, 500, out.error || out.output || 'no se pudo cambiar el arranque automatico');
    sendJson(res, 200, out);
  });
}
