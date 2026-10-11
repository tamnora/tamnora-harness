import { detectProcs, killPort, portInfo } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { requireLocal, resolveDirOr400 } from '../lib/workspace.js';

export function registerProcs(route, ctx) {
  route('GET', '/api/procs', ({ res }) => {
    sendJson(res, 200, { enabled: ctx.procsEnabled, allow: ctx.procs.allowed, procs: ctx.procs.list() });
  });

  route('GET', '/api/procs/detect', ({ res, query }) => {
    if (!ctx.procsEnabled) return sendJson(res, 200, { cwd: ctx.cwd, chips: [] });
    const dir = resolveDirOr400(res, query.get('cwd'), ctx.cwd);
    if (!dir) return;
    const chips = detectProcs(dir).map((chip) => ({ ...chip, allowed: ctx.procs.allows(chip.command) }));
    sendJson(res, 200, { cwd: dir, chips });
  });

  route('POST', '/api/procs/start', async ({ req, res }) => {
    if (!ctx.authEnabled && !requireLocal(req, res, 'Iniciar procesos solo está disponible en conexiones locales.')) {
      return;
    }
    if (!ctx.procsEnabled) return sendError(res, 403, 'Los procesos están deshabilitados (processes.enabled = false).');
    const body = await readJson(req);
    const dir = resolveDirOr400(res, body.cwd, ctx.cwd);
    if (!dir) return;
    try {
      const proc = ctx.procs.start({ cwd: dir, command: body.command, args: body.args, port: body.port });
      sendJson(res, 201, { proc });
    } catch (error) {
      sendError(res, 400, error.message);
    }
  });

  route('GET', '/api/procs/:id/logs', ({ res, params, query }) => {
    const data = ctx.procs.logs(params.id, Number(query.get('since')) || 0);
    if (!data) return sendError(res, 404, 'Proceso no encontrado.');
    sendJson(res, 200, data);
  });

  route('POST', '/api/procs/:id/stop', ({ req, res, params }) => {
    if (!ctx.authEnabled && !requireLocal(req, res, 'Detener procesos solo está disponible en conexiones locales.')) {
      return;
    }
    if (!ctx.procs.stop(params.id)) return sendError(res, 404, 'Proceso no encontrado.');
    sendJson(res, 200, { ok: true });
  });

  async function killPortHandler({ req, res }) {
    if (!requireLocal(req, res, 'Matar procesos solo está disponible en conexiones locales.')) {
      return;
    }
    const body = await readJson(req);
    try {
      sendJson(res, 200, await killPort(body.port));
    } catch (error) {
      sendError(res, 400, error.message);
    }
  }

  route('POST', '/api/procs/kill', killPortHandler);

  route('POST', '/api/ports/kill', killPortHandler);

  route('GET', '/api/ports/:port', async ({ req, res, params }) => {
    if (!requireLocal(req, res, 'Consultar puertos solo está disponible en conexiones locales.')) {
      return;
    }
    try {
      sendJson(res, 200, await portInfo(params.port));
    } catch (error) {
      sendError(res, 400, error.message);
    }
  });
}
