import { readJson, sendJson, sendError } from '../lib/http.js';

/**
 * Trabajos en segundo plano (ver `docs/coordinador.md`). El alta no es una ruta:
 * es `task({ background: true })` desde el turno. Aca se listan y se detienen.
 */
export function registerJobs(route, ctx) {
  route('GET', '/api/jobs', ({ res, query }) => {
    const sessionId = query.get('sessionId') || null;
    const active = ctx.jobs.list().filter((job) => !sessionId || job.sessionId === sessionId);
    const recent = ctx.jobs.recent({ sessionId, limit: Number(query.get('limit')) || 20 });
    sendJson(res, 200, { active, recent, limits: ctx.jobs.limits });
  });

  // Kill switch: detiene todos (o los de una sesion).
  route('POST', '/api/jobs/stop-all', async ({ req, res }) => {
    const body = await readJson(req).catch(() => ({}));
    const stopped = ctx.jobs.stopAll({ sessionId: body?.sessionId || null });
    sendJson(res, 200, { ok: true, stopped });
  });

  route('POST', '/api/jobs/:id/stop', ({ res, params }) => {
    const stopped = ctx.jobs.stop(params.id);
    if (!stopped) return sendError(res, 404, 'Trabajo no encontrado o ya terminado.');
    sendJson(res, 200, { ok: true, stopped: true, id: params.id });
  });
}
