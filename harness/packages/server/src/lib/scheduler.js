// Tareas programadas: un tick por minuto revisa `schedules` y dispara las que
// vencieron. `shell` usa la allowlist de procesos; `agent` corre un turno
// headless en una sesion (reusa runManager, asi que los canales avisan solos).

import {
  runAgent,
  createTools,
  resolveMode,
  parseScheduleSpec,
  nextRun,
  runObjective,
  buildAttemptMessages,
  MAX_TOOL_ROUNDS,
} from './core.js';
import {
  combineToolset,
  composeAgentMessages,
  buildUserMessage,
  resolveProviderFor,
  toolCallPayload,
  toolResultPayload,
} from './agentRun.js';
import { createSubagentTool } from './tasks.js';
import { generateImage } from './imagegen.js';
import { createRulesInjector } from './rules.js';
import { enabledAgents } from './agents.js';
import { createObjectiveVerifier, objectiveBackoff } from './objectives.js';
import { objectiveForSession, objectiveReply, objectiveView, saveObjectiveReport } from './objectiveTurn.js';

// Cuantas corridas se guardan por tarea (las mas viejas se descartan).
export const RUN_RETENTION = 30;

/**
 * Sesion de la corrida. Por defecto es **efimera**: una por ejecucion y con
 * contexto limpio. Asi el historial no crece sin fin (antes una sola sesion
 * acumulaba megabytes que se reenviaban enteros cada dia) y el resultado no
 * depende de que esa sesion aparezca en la lista de chats. Si la tarea declara
 * `sessionId` se usa esa: es el unico caso donde conviene continuidad.
 */
function openRunSession(ctx, schedule, { providerId, model, cwd, mode }) {
  const payload = schedule.payload ?? {};
  if (payload.sessionId && ctx.store.getSession(payload.sessionId)) return payload.sessionId;
  return ctx.store.createSession({
    title: `Tarea: ${schedule.name || schedule.id}`,
    provider: providerId,
    model,
    cwd,
    // `ephemeral` la distingue de la sesion que declaro el usuario: cuando su
    // corrida se poda o la tarea se borra, se borra con ella.
    meta: { scheduler: true, scheduleId: schedule.id, mode: mode.id, ephemeral: true },
  });
}

/** El informe de la corrida anterior, para no repetirlo y comparar el corte. */
const PREVIOUS_REPORT_CAP = 6000;

function withPreviousReport(prompt, previous) {
  const text = String(previous ?? '').trim();
  if (!text) return prompt;
  const head = text.length > PREVIOUS_REPORT_CAP ? `${text.slice(0, PREVIOUS_REPORT_CAP)}\n…` : text;
  return `${prompt}\n\n---\nInforme de la corrida anterior (usalo para no repetir lo mismo y para comparar el corte):\n\n${head}`;
}

async function runAgentSchedule(ctx, schedule) {
  const payload = schedule.payload ?? {};
  const cwd = schedule.cwd || ctx.cwd;
  const providerId = payload.provider || ctx.effectiveProviderId();
  const model = payload.model || ctx.effectiveModel();
  if (!model) throw new Error('Falta el modelo para la tarea.');
  const mode = resolveMode(payload.mode ?? 'agent');
  const basePrompt = String(payload.prompt ?? '').trim() || `Ejecutá la tarea programada "${schedule.name}".`;

  const sessionId = openRunSession(ctx, schedule, { providerId, model, cwd, mode });
  const previous = ctx.store.listScheduleRuns(schedule.id, 1)[0]?.report ?? '';
  const prompt = withPreviousReport(basePrompt, previous);

  const run = ctx.runs.start(sessionId);
  if (!run) throw new Error('La sesión de la tarea ya está corriendo.');

  let mcp = null;
  try {
    mcp = await ctx.getMcp(cwd);
  } catch (error) {
    process.stderr.write(`tamnora: MCP no disponible en la tarea programada: ${error?.message ?? error}\n`);
    mcp = null;
  }

  const signal = ctx.runs.signal(sessionId);
  const sessionRecord = ctx.store.getSession(sessionId);
  const history = ctx.store.getMessages(sessionId);
  const userMessage = buildUserMessage(prompt, [], 'scheduler');
  const messages = await composeAgentMessages({ ctx, cwd, mode, history, userMessage, sessionRecord });
  ctx.store.addMessage(sessionId, userMessage);
  const prefixLength = messages.length;

  const local = createTools({
    root: cwd,
    enabled: mode.tools ?? undefined,
    permissions: ctx.effectivePermissions(),
    writeExtensions: mode.writeExtensions,
    yes: true,
    mcp,
    mcpMode: ctx.effectiveMcpMode(),
    mcpPinned: ctx.effectiveMcpPinned(),
    signal,
    onImage: (req) => generateImage(ctx, req),
  });
  const exposeAdmin = !mode.tools;
  const admin = ctx.agentTools;
  const projectPlugins = await ctx.getPlugins(cwd);
  const emit = (type, data, agentId = null) => ctx.runs.emit(sessionId, type, data, { agentId });
  const tasks = createSubagentTool(ctx, {
    sessionId,
    cwd,
    providerId,
    model,
    parentMode: mode,
    effort: ctx.effectiveEffort?.() ?? '',
    agents: enabledAgents(ctx),
    permissions: ctx.effectivePermissions(),
    mcp,
    mcpMode: ctx.effectiveMcpMode(),
    mcpPinned: ctx.effectiveMcpPinned(),
    signal,
    exclude: admin.definitions.map((d) => d.function.name),
    emit,
    // El scheduler corre headless y ya autoriza todo (`approve: async () => true`),
    // asi que el subagente tiene que poder hacer lo mismo en vez de chocar con
    // permisos `ask` que nadie va a contestar.
    autoApprove: true,
    maxTokens: ctx.effectiveMaxTokens?.() || 0,
    maxDurationMs: ctx.effectiveMaxDurationMs?.() || 0,
    stallWarnMs: ctx.config.stallWarnMs,
    // Una tarea programada tambien puede delegar en segundo plano (mismos topes).
    jobs: ctx.jobs,
    turn: { count: 0 },
  });
  const { definitions, execute } = combineToolset({
    local,
    admin,
    tasks,
    plugins: exposeAdmin ? projectPlugins : null,
    exposeAdmin,
    approve: async () => true,
  });
  const { provider, config } = resolveProviderFor(ctx, providerId);

  try {
    // Un intento = un turno. Si la sesion tiene un objetivo y el modo es
    // Autonomo, `runObjective` la repite hasta cumplirlo; sin objetivo corre una
    // sola vez, como antes.
    const attempt = async (extra = []) => {
      const result = await runAgent({
        provider,
        config,
        model,
        messages: extra.length ? [...messages, ...extra] : messages,
        tools: definitions,
        execute,
        toolContext: { cwd, sessionId },
        onLifecycle: createRulesInjector({ cwd, patterns: ctx.config.rules ?? [] }) ?? undefined,
        redactExtra: ctx.secretExtra?.() ?? [],
        signal,
        maxRounds: ctx.effectiveMaxRounds?.() || MAX_TOOL_ROUNDS,
        maxTokens: ctx.effectiveMaxTokens?.() || 0,
        maxDurationMs: ctx.effectiveMaxDurationMs?.() || 0,
        maxOutputTokens: ctx.effectiveMaxOutputTokens?.() || 0,
        promptCaching: ctx.effectivePromptCaching?.() ?? ctx.config.promptCaching === true,
        reasoningEffort: ctx.effectiveEffort?.() ?? '',
        onEvent(event) {
          if (event.type === 'text') emit('text', { full: event.full });
          else if (event.type === 'reasoning') emit('reasoning', { full: event.full });
          else if (event.type === 'tool_call') emit('tool_call', toolCallPayload(event));
          else if (event.type === 'tool_result') emit('tool_result', { id: event.id, name: event.name, ...toolResultPayload(event) });
          else if (event.type === 'usage') emit('usage', { tokens: event.usage });
        },
      });
      // Cada intento persiste lo suyo: si uno posterior se corta, el anterior no
      // se pierde. `extra` son los mensajes del objetivo y no van al historial.
      ctx.store.addMessages(
        sessionId,
        result.messages.slice(prefixLength + extra.length).map((m) => ({ ...m, channel: 'scheduler' }))
      );
      return result;
    };

    const objective = objectiveForSession(sessionRecord, mode.id);
    let result;
    let outcome = null;
    if (objective) {
      outcome = await runObjective({
        objective,
        ...objectiveBackoff(ctx.config),
        runAttempt: async ({ attempt: n, report }) =>
          attempt(buildAttemptMessages(objective, { attempt: n, report }).map((m) => m.content)),
        // Sin UI: los comandos de los criterios se autorizan porque la tarea
        // programada ya corre con `yes: true`.
        verify: createObjectiveVerifier({ root: cwd, approve: async () => true, permissions: ctx.effectivePermissions(), signal }),
        signal,
      });
      result = outcome.lastRun ?? {};
      saveObjectiveReport(ctx.store, sessionId, objectiveView(objective, outcome), 'scheduler');
    } else {
      result = await attempt();
    }
    // El informe es lo que se guarda como resultado de la corrida: con
    // objetivo el cierre ya es el informe; sin objetivo, el texto final.
    const report = objectiveReply(result.content, outcome?.report);
    const tokens = result.usage?.total_tokens ?? null;
    ctx.runs.emit(sessionId, 'done', {
      sessionId,
      content: report,
      rounds: result.rounds,
      stopReason: outcome?.stopReason ?? result.stopReason,
      wrappedUp: result.wrappedUp === true,
      tokens: result.usage ?? null,
      schedule: schedule.id,
    });
    return { ok: true, sessionId, report, tokens, rounds: result.rounds ?? null };
  } finally {
    ctx.runs.finish(sessionId);
  }
}

function runShellSchedule(ctx, schedule) {
  const payload = schedule.payload ?? {};
  if (!ctx.procsEnabled) throw new Error('Los procesos están deshabilitados.');
  const cwd = schedule.cwd || ctx.cwd;
  const proc = ctx.procs.start({ cwd, command: payload.command, args: payload.args ?? [], port: payload.port });
  const label = [payload.command, ...(payload.args ?? [])].join(' ');
  // Tambien deja informe: es lo que muestra la consola al abrir la corrida y una
  // corrida sin texto se veria como una corrida vacia.
  return { ok: true, procId: proc.id, report: `Arrancó \`${label}\` (proceso \`${proc.id}\`).` };
}

async function executeSchedule(ctx, schedule) {
  if (schedule.type === 'shell') return runShellSchedule(ctx, schedule);
  return runAgentSchedule(ctx, schedule);
}

/**
 * Crea el scheduler. `tick()` revisa y dispara lo vencido; `start()` lo corre
 * cada `intervalMs` (default 30 s). `runNow(id)` dispara una tarea a mano.
 */
export function createScheduler(ctx, { intervalMs = 30000, log = () => {} } = {}) {
  let timer = null;
  let ticking = false;
  // Tareas con una corrida en curso. Con sesion efimera cada corrida abre la
  // suya, asi que el freno de `runs.start` ya no las separa: dos clics en
  // "correr" (o el tick coincidiendo con un run manual) lanzarian dos turnos en
  // paralelo sobre el mismo workspace.
  const inFlight = new Set();

  function plan(schedule, from = Date.now()) {
    const parsed = parseScheduleSpec(schedule.spec);
    return parsed ? nextRun(parsed, from) : null;
  }

  /** Las sesiones de las corridas podadas no le sirven a nadie: se borran. */
  function dropPrunedSessions(removed) {
    for (const run of removed) {
      if (run.sessionId) ctx.store.deleteEphemeralSession(run.sessionId);
    }
  }

  /**
   * Corre la tarea y deja la corrida registrada con su informe. El registro va
   * al `schedule_runs` de la tarea (no a la sesion): es lo que la consola lee
   * para mostrar las corridas y el resultado de cada una.
   */
  async function fire(schedule, { trigger = 'tick', runId = null } = {}) {
    if (!schedule) throw new Error('Tarea no encontrada.');
    if (inFlight.has(schedule.id)) throw new Error('La tarea ya está corriendo.');
    inFlight.add(schedule.id);
    const next = plan(schedule);
    const startedAt = Date.now();
    const runKey = runId ?? undefined;
    ctx.store.markScheduleRun(schedule.id, { status: 'running', nextRun: next });
    try {
      const result = await executeSchedule(ctx, schedule);
      const finishedAt = Date.now();
      ctx.store.addScheduleRun({
        id: runKey,
        scheduleId: schedule.id,
        startedAt,
        finishedAt,
        status: 'ok',
        sessionId: result?.sessionId ?? null,
        report: result?.report ?? '',
        tokens: result?.tokens ?? null,
        rounds: result?.rounds ?? null,
        durationMs: finishedAt - startedAt,
        trigger,
      });
      dropPrunedSessions(ctx.store.pruneScheduleRuns(schedule.id, RUN_RETENTION));
      ctx.store.markScheduleRun(schedule.id, { status: 'ok', nextRun: next });
      log(`tarea "${schedule.id}" ok`);
      return result;
    } catch (error) {
      const message = String(error?.message ?? error);
      const finishedAt = Date.now();
      ctx.store.addScheduleRun({
        id: runKey,
        scheduleId: schedule.id,
        startedAt,
        finishedAt,
        status: 'error',
        error: message,
        durationMs: finishedAt - startedAt,
        trigger,
      });
      dropPrunedSessions(ctx.store.pruneScheduleRuns(schedule.id, RUN_RETENTION));
      ctx.store.markScheduleRun(schedule.id, { status: `error: ${message}`.slice(0, 140), nextRun: next });
      log(`tarea "${schedule.id}" falló: ${message}`);
      throw error;
    } finally {
      inFlight.delete(schedule.id);
    }
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      for (const schedule of ctx.store.dueSchedules()) {
        try {
          await fire(schedule);
        } catch {
          // seguir con las siguientes
        }
      }
    } finally {
      ticking = false;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(
      () =>
        tick().catch((error) => {
          process.stderr.write(`tamnora: tick del planificador falló: ${error?.message ?? error}\n`);
        }),
      intervalMs
    );
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    start,
    stop,
    tick,
    fire,
    isRunning: (id) => inFlight.has(id),
    runNow: (id, options = {}) => fire(ctx.store.getSchedule(id), { trigger: 'manual', ...options }),
  };
}

/**
 * Migracion de las tareas que corrian en una sesion de largo plazo: importa el
 * informe de cada turno a `schedule_runs` y esconde esa sesion del sidebar, para
 * que el historial viejo se lea como corridas y no se pierda.
 *
 * Idempotente: despues de importar borra `scheduleSession:<id>`, que es la marca
 * de "todavia tiene historial sin importar".
 */
export function importLegacyReports(ctx, { log = () => {} } = {}) {
  const imported = [];
  for (const schedule of ctx.store.listSchedules()) {
    const key = `scheduleSession:${schedule.id}`;
    const sessionId = ctx.store.getSetting(key);
    if (!sessionId) continue;
    const session = ctx.store.getSession(sessionId);
    if (!session) {
      ctx.store.deleteSetting(key);
      continue;
    }
    const runs = legacyReports(ctx.store.getMessages(sessionId, { withDates: true }));
    // Se importan las ultimas, las mismas que la UI puede mostrar: guardar
    // cientos y que el listado corte en RUN_RETENTION dejaba historial
    // inalcanzable y un `runCount` que nadie podia llegar a ver.
    const keep = runs.slice(-RUN_RETENTION);
    const skipped = runs.length - keep.length;
    for (const run of keep) {
      ctx.store.addScheduleRun({
        scheduleId: schedule.id,
        startedAt: run.startedAt,
        finishedAt: run.startedAt,
        status: 'ok',
        sessionId,
        report: run.report,
        trigger: 'import',
      });
    }
    // El informe ahora vive en las corridas: la sesion deja de ser el resultado
    // de la tarea y no tiene por que ocupar lugar en la lista de chats.
    ctx.store.touchSession(sessionId, { meta: { scheduler: true, scheduleId: schedule.id } });
    ctx.store.deleteSetting(key);
    if (keep.length) {
      imported.push({ scheduleId: schedule.id, sessionId, runs: keep.length, skipped });
      log(`tarea "${schedule.id}": importadas ${keep.length} corridas${skipped ? ` (${skipped} viejas descartadas)` : ''}`);
    }
  }
  return imported;
}

/**
 * Corta el historial de una sesion en turnos (cada uno arranca en un mensaje de
 * usuario) y se queda con el texto final de cada turno: eso era el informe.
 * Los turnos que no llegaron a producir texto final no se importan.
 */
function legacyReports(messages) {
  const out = [];
  let current = null;
  for (const message of messages) {
    if (message.role === 'user') {
      if (current) out.push(current);
      current = { startedAt: message.createdAt, last: null };
      continue;
    }
    if (!current) continue;
    if (message.role === 'assistant' && String(message.content ?? '').trim()) current.last = message;
  }
  if (current) out.push(current);
  return out
    .filter((turn) => turn.last)
    .map((turn) => ({ startedAt: turn.startedAt, report: String(turn.last.content) }));
}
