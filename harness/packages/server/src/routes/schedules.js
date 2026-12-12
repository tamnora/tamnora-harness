// Tareas programadas: CRUD + corridas + "correr ahora". El tick vive en
// lib/scheduler.js; el resultado de cada corrida en `schedule_runs`.

import { randomUUID } from 'node:crypto';
import { parseScheduleSpec, nextRunFor } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const RUNS_PAGE = 30;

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

/**
 * La tarea con lo que necesita la lista: cuantas corridas tiene y la ultima.
 * `stats` viene de una sola consulta agregada (con muchas tareas, preguntar por
 * cada una eran dos queries por fila).
 */
function withRunInfo(ctx, schedule, stats = null) {
  const info = stats ?? ctx.store.scheduleRunStats();
  const own = info.get(schedule.id) ?? null;
  return {
    ...schedule,
    runCount: own?.count ?? 0,
    lastRunId: own?.lastId ?? null,
    lastRunAt: own?.lastAt ?? schedule.lastRun ?? null,
  };
}

/** Resumen de una corrida para el listado: sin el informe, que puede ser largo. */
function runSummary(run) {
  return {
    id: run.id,
    scheduleId: run.scheduleId,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    status: run.status,
    error: run.error,
    tokens: run.tokens,
    rounds: run.rounds,
    durationMs: run.durationMs,
    trigger: run.trigger,
    sessionId: run.sessionId,
    chars: String(run.report ?? '').length,
  };
}

export function registerSchedules(route, ctx) {
  route('GET', '/api/schedules', ({ res }) => {
    const stats = ctx.store.scheduleRunStats();
    sendJson(res, 200, { schedules: ctx.store.listSchedules().map((s) => withRunInfo(ctx, s, stats)) });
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
    sendJson(res, 201, { schedule: withRunInfo(ctx, schedule) });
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
    sendJson(res, 200, { schedule: withRunInfo(ctx, schedule) });
  });

  route('POST', '/api/schedules/:id/toggle', ({ res, params }) => {
    const current = ctx.store.getSchedule(params.id);
    if (!current) return sendError(res, 404, 'Tarea no encontrada.');
    const enabled = !current.enabled;
    ctx.store.setScheduleEnabled(current.id, enabled);
    // Solo se reprograma: `markScheduleRun` no va aca porque escribiria
    // `last_run` y una pausa no es una corrida.
    ctx.store.setScheduleNextRun(current.id, enabled ? nextRunFor(current.spec) : null);
    sendJson(res, 200, { id: current.id, enabled, schedule: withRunInfo(ctx, ctx.store.getSchedule(current.id)) });
  });

  route('DELETE', '/api/schedules/:id', ({ res, params }) => {
    const current = ctx.store.getSchedule(params.id);
    if (!current) return sendError(res, 404, 'Tarea no encontrada.');
    ctx.store.deleteSchedule(params.id);
    const stats = ctx.store.scheduleRunStats();
    sendJson(res, 200, { schedules: ctx.store.listSchedules().map((s) => withRunInfo(ctx, s, stats)) });
  });

  route('GET', '/api/schedules/:id/runs', ({ res, params, query }) => {
    const current = ctx.store.getSchedule(params.id);
    if (!current) return sendError(res, 404, 'Tarea no encontrada.');
    const limit = Number(query.get('limit')) || RUNS_PAGE;
    const runs = ctx.store.listScheduleRuns(params.id, limit).map(runSummary);
    sendJson(res, 200, { schedule: withRunInfo(ctx, current), runs });
  });

  route('GET', '/api/schedules/runs/:runId', ({ res, params }) => {
    const run = ctx.store.getScheduleRun(params.runId);
    if (!run) return sendError(res, 404, 'Corrida no encontrada.');
    sendJson(res, 200, { run: { ...runSummary(run), report: run.report || '' } });
  });

  /**
   * Corre la tarea ahora. Responde 202 con el id de la corrida en cuanto arranca:
   * esperar el turno entero dejaba el boton colgado minutos. El progreso va por
   * `/api/events` (run_start/run_end) y el resultado queda en las corridas.
   * Si ya hay una corrida en curso responde 409: el turno en paralelo sobre el
   * mismo workspace no lo frena nadie mas (cada corrida abre su sesion).
   */
  route('POST', '/api/schedules/:id/run', ({ res, params }) => {
    const current = ctx.store.getSchedule(params.id);
    if (!current) return sendError(res, 404, 'Tarea no encontrada.');
    if (!ctx.scheduler) return sendError(res, 503, 'El planificador no está activo.');
    if (ctx.scheduler.isRunning?.(params.id)) return sendError(res, 409, 'La tarea ya está corriendo.');
    // El shell es sincronico y corto; el agente puede tardar minutos.
    if (current.type === 'shell') {
      return ctx.scheduler
        .runNow(params.id)
        .then((result) =>
          sendJson(res, 200, { ok: true, accepted: false, result, schedule: withRunInfo(ctx, ctx.store.getSchedule(params.id)) })
        )
        .catch((error) => sendError(res, 500, `La tarea falló: ${error?.message ?? error}`));
    }
    const runId = randomUUID();
    ctx.scheduler
      .runNow(params.id, { runId })
      .catch((error) => process.stderr.write(`tamnora: tarea "${params.id}" falló: ${error?.message ?? error}\n`));
    sendJson(res, 202, { ok: true, accepted: true, runId, schedule: withRunInfo(ctx, current) });
  });
}
