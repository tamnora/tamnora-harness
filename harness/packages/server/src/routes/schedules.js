// Tareas programadas: CRUD + "correr ahora". El tick vive en lib/scheduler.js.

import { randomUUID } from 'node:crypto';
import { parseScheduleSpec, nextRunFor } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

function sanitizeId(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function buildPayload(body, type) {
  if (type === 'shell') {
    const args = Array.isArray(body.args)
      ? body.args.map(String)
      : String(body.args ?? '').trim()
        ? String(body.args).match(/(?:[^\s"]+|"[^"]*")+/g).map((s) => s.replace(/^"|"$/g, ''))
        : [];
    return { command: String(body.command ?? '').trim(), args, port: body.port ?? null };
  }
  return {
    prompt: String(body.prompt ?? '').trim(),
    mode: body.mode === 'plan' ? 'plan' : 'agent',
    model: body.model || undefined,
    provider: body.provider || undefined,
    sessionId: body.sessionId || undefined,
  };
}

function validate(type, payload) {
  if (type === 'shell' && !payload.command) return 'Una tarea shell necesita "command".';
  if (type === 'agent' && !payload.prompt) return 'Una tarea agent necesita "prompt".';
  return null;
}

export function registerSchedules(route, ctx) {
  route('GET', '/api/schedules', ({ res }) => {
    sendJson(res, 200, { schedules: ctx.store.listSchedules() });
  });

  route('POST', '/api/schedules', async ({ req, res }) => {
    const body = await readJson(req);
    const spec = String(body.spec ?? '').trim();
    if (!parseScheduleSpec(spec)) {
      return sendError(res, 400, 'Especificación inválida. Ej.: "every 30 m", "daily 09:00", "0 6 * * 1".');
    }
    const id = sanitizeId(body.id || body.name) || randomUUID().slice(0, 8);
    if (!ID_PATTERN.test(id)) return sendError(res, 400, 'Id de tarea inválido.');
    if (ctx.store.getSchedule(id)) return sendError(res, 409, `Ya existe una tarea con id "${id}".`);
    const type = body.type === 'shell' ? 'shell' : 'agent';
    const payload = buildPayload(body, type);
    const problem = validate(type, payload);
    if (problem) return sendError(res, 400, problem);
    const schedule = ctx.store.saveSchedule({
      id,
      name: String(body.name ?? id).trim() || id,
      type,
      spec,
      cwd: body.cwd || ctx.cwd,
      enabled: body.enabled !== false,
      payload,
      nextRun: nextRunFor(spec),
    });
    sendJson(res, 201, { schedule });
  });

  route('PUT', '/api/schedules/:id', async ({ req, res, params }) => {
    const current = ctx.store.getSchedule(params.id);
    if (!current) return sendError(res, 404, 'Tarea no encontrada.');
    const body = await readJson(req);
    const spec = body.spec === undefined ? current.spec : String(body.spec).trim();
    if (!parseScheduleSpec(spec)) return sendError(res, 400, 'Especificación inválida.');
    const type = body.type === 'shell' || body.type === 'agent' ? body.type : current.type;
    const merged = { ...current.payload, ...buildPayload(body, type) };
    const problem = validate(type, merged);
    if (problem) return sendError(res, 400, problem);
    const schedule = ctx.store.saveSchedule({
      id: current.id,
      name: body.name ?? current.name,
      type,
      spec,
      cwd: body.cwd ?? current.cwd,
      enabled: body.enabled === undefined ? current.enabled : body.enabled !== false,
      payload: merged,
      nextRun: nextRunFor(spec),
    });
    sendJson(res, 200, { schedule });
  });

  route('POST', '/api/schedules/:id/toggle', ({ res, params }) => {
    const current = ctx.store.getSchedule(params.id);
    if (!current) return sendError(res, 404, 'Tarea no encontrada.');
    const enabled = !current.enabled;
    ctx.store.setScheduleEnabled(current.id, enabled);
    const nextRun = enabled ? nextRunFor(current.spec) : null;
    ctx.store.markScheduleRun(current.id, { status: current.lastStatus, nextRun });
    sendJson(res, 200, { id: current.id, enabled, schedule: ctx.store.getSchedule(current.id) });
  });

  route('DELETE', '/api/schedules/:id', ({ res, params }) => {
    const current = ctx.store.getSchedule(params.id);
    if (!current) return sendError(res, 404, 'Tarea no encontrada.');
    ctx.store.deleteSchedule(params.id);
    sendJson(res, 200, { schedules: ctx.store.listSchedules() });
  });

  route('POST', '/api/schedules/:id/run', async ({ res, params }) => {
    const current = ctx.store.getSchedule(params.id);
    if (!current) return sendError(res, 404, 'Tarea no encontrada.');
    if (!ctx.scheduler) return sendError(res, 503, 'El planificador no está activo.');
    try {
      const result = await ctx.scheduler.runNow(params.id);
      sendJson(res, 200, { ok: true, result, schedule: ctx.store.getSchedule(params.id) });
    } catch (error) {
      sendError(res, 500, `La tarea falló: ${error?.message ?? error}`);
    }
  });
}
