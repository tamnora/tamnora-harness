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
import { createObjectiveVerifier } from './objectives.js';
import { objectiveForSession, objectiveReply, objectiveView, saveObjectiveReport } from './objectiveTurn.js';

function scheduleSessionId(ctx, schedule) {
  const payload = schedule.payload ?? {};
  if (payload.sessionId) return payload.sessionId;
  return ctx.store.getSetting(`scheduleSession:${schedule.id}`) ?? null;
}

async function runAgentSchedule(ctx, schedule) {
  const payload = schedule.payload ?? {};
  const cwd = schedule.cwd || ctx.cwd;
  const providerId = payload.provider || ctx.effectiveProviderId();
  const model = payload.model || ctx.effectiveModel();
  if (!model) throw new Error('Falta el modelo para la tarea.');
  const mode = resolveMode(payload.mode ?? 'agent');
  const prompt = String(payload.prompt ?? '').trim() || `Ejecutá la tarea programada "${schedule.name}".`;

  let sessionId = scheduleSessionId(ctx, schedule);
  if (!sessionId || !ctx.store.getSession(sessionId)) {
    sessionId = ctx.store.createSession({ title: `Tarea: ${schedule.name}`, provider: providerId, model, cwd });
    ctx.store.setSetting(`scheduleSession:${schedule.id}`, sessionId);
  }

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
    ctx.runs.emit(sessionId, 'done', {
      sessionId,
      // Con objetivo, el cierre es el informe: dice que se midio y que no.
      content: objectiveReply(result.content, outcome?.report),
      rounds: result.rounds,
      stopReason: outcome?.stopReason ?? result.stopReason,
      wrappedUp: result.wrappedUp === true,
      tokens: result.usage ?? null,
      schedule: schedule.id,
    });
    return { ok: true, sessionId };
  } finally {
    ctx.runs.finish(sessionId);
  }
}

function runShellSchedule(ctx, schedule) {
  const payload = schedule.payload ?? {};
  if (!ctx.procsEnabled) throw new Error('Los procesos están deshabilitados.');
  const cwd = schedule.cwd || ctx.cwd;
  const proc = ctx.procs.start({ cwd, command: payload.command, args: payload.args ?? [], port: payload.port });
  return { ok: true, procId: proc.id };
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

  function plan(schedule, from = Date.now()) {
    const parsed = parseScheduleSpec(schedule.spec);
    return parsed ? nextRun(parsed, from) : null;
  }

  async function fire(schedule) {
    const next = plan(schedule);
    ctx.store.markScheduleRun(schedule.id, { status: 'running', nextRun: next });
    try {
      const result = await executeSchedule(ctx, schedule);
      ctx.store.markScheduleRun(schedule.id, { status: 'ok', nextRun: next });
      log(`tarea "${schedule.id}" ok`);
      return result;
    } catch (error) {
      const message = String(error?.message ?? error);
      ctx.store.markScheduleRun(schedule.id, { status: `error: ${message}`.slice(0, 140), nextRun: next });
      log(`tarea "${schedule.id}" falló: ${message}`);
      throw error;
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

  return { start, stop, tick, fire, runNow: (id) => fire(ctx.store.getSchedule(id)) };
}
