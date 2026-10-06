import { detectProcs, killPort } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { isLoopback, resolveExistingDir } from '../lib/workspace.js';

export function registerProcs(route, ctx) {
  route('GET', '/api/procs', ({ res }) => {
    sendJson(res, 200, { enabled: ctx.procsEnabled, allow: ctx.procs.allowed, procs: ctx.procs.list() });
  });

  route('GET', '/api/procs/detect', ({ res, query }) => {
    let dir;
    try {
      dir = resolveExistingDir(query.get('cwd') || ctx.cwd);
    } catch (error) {
      return sendError(res, 400, error.message);
    }
    sendJson(res, 200, { cwd: dir, chips: detectProcs(dir) });
  });

  route('POST', '/api/procs/start', async ({ req, res }) => {
    if (!ctx.procsEnabled) return sendError(res, 403, 'Los procesos están deshabilitados (processes.enabled = false).');
    const body = await readJson(req);
    let dir;
    try {
      dir = resolveExistingDir(body.cwd || ctx.cwd);
    } catch (error) {
      return sendError(res, 400, error.message);
    }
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

  route('POST', '/api/procs/:id/stop', ({ res, params }) => {
    if (!ctx.procs.stop(params.id)) return sendError(res, 404, 'Proceso no encontrado.');
    sendJson(res, 200, { ok: true });
  });

  route('POST', '/api/procs/kill', async ({ req, res }) => {
    if (!isLoopback(req.socket.localAddress)) {
      return sendError(res, 403, 'Matar procesos solo está disponible en conexiones locales.');
    }
    const body = await readJson(req);
    try {
      sendJson(res, 200, await killPort(body.port));
    } catch (error) {
      sendError(res, 400, error.message);
    }
  });
}
