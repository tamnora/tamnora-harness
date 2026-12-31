// Auto-turno del coordinador cuando termina un trabajo en segundo plano (ver
// `docs/coordinador.md`, tanda 3): el agente de la sesion retoma la palabra y le
// cuenta a la persona que paso, sin que tenga que escribir primero.
//
// Es un turno **corto y acotado**: no puede lanzar trabajos en segundo plano (si
// no, un trabajo que lanza un reporte que lanza un trabajo seria un bucle), y no
// corre si la sesion ya esta ocupada. El resumen del trabajo ya quedo como
// mensaje `job` en el historial, asi que el modelo lo tiene en el contexto.

import { runAgent, createTools, resolveMode, MAX_TOOL_ROUNDS } from './core.js';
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
import { randomUUID } from 'node:crypto';

/** Tope de rondas del turno de reporte: es para avisar, no para trabajar. */
const REPORT_MAX_ROUNDS = 4;
const REPORT_MAX_CHARS = 4000;

/** El texto que dispara el turno: el hecho, para que el agente lo cuente. */
export function jobReportPrompt({ title, status, summary, stopReason = null }) {
  const head = String(summary ?? '').trim();
  const cut = head.length > REPORT_MAX_CHARS ? `${head.slice(0, REPORT_MAX_CHARS)}\n…` : head;
  const estado = status === 'done' ? 'terminó bien' : status === 'aborted' ? 'se detuvo' : 'falló';
  const corte = stopReason && stopReason !== 'end_turn' ? ` · motivo: ${stopReason}` : '';
  return [
    `Aviso automático: el trabajo en segundo plano "${title || 'trabajo'}" ${estado} (${status}${corte}).`,
    'Su resumen:',
    '',
    cut || '(sin resumen)',
    '',
    'Contale al usuario en una o dos frases qué pasó y qué sigue, con tus palabras. No repitas el resumen entero, no pidas confirmación y no lances trabajos nuevos.',
  ].join('\n');
}

/**
 * Corre el turno de reporte en la sesion. Devuelve `{ ok, skipped }`; nunca lanza
 * (un reporte que falla no puede romper el cierre del trabajo).
 */
export async function reportJobTurn(ctx, { sessionId, title, status = 'done', summary = '', stopReason = null } = {}) {
  if (!sessionId) return { ok: false, skipped: 'sin-sesion' };
  if (ctx.jobs?.reportMode?.() === 'manual') return { ok: false, skipped: 'manual' };
  const session = ctx.store.getSession(sessionId);
  if (!session) return { ok: false, skipped: 'sesion-inexistente' };
  // Lo normal es que el trabajo termine **mientras el turno del coordinador
  // sigue** (el que lo lanzó). En vez de perder el aviso, se espera a que la
  // sesion quede libre, con tope: si sigue ocupada, el resumen ya esta en el
  // historial y se vera en el proximo turno.
  for (let i = 0; i < 6 && ctx.runs.isActive(sessionId); i += 1) {
    await ctx.runs.waitForIdle(sessionId);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (ctx.runs.isActive(sessionId)) return { ok: false, skipped: 'ocupada' };
  const run = ctx.runs.start(sessionId);
  if (!run) return { ok: false, skipped: 'ocupada' };

  const cwd = session.cwd || ctx.cwd;
  const providerId = session.provider || ctx.effectiveProviderId();
  const model = session.model || ctx.effectiveModel();
  const mode = resolveMode(session.meta?.mode ?? 'plan');
  const signal = ctx.runs.signal(sessionId);
  const emit = (type, data, agentId = null) => ctx.runs.emit(sessionId, type, data, { agentId });

  try {
    if (!model) throw new Error('Falta el modelo para el reporte.');
    let mcp = null;
    try {
      mcp = await ctx.getMcp(cwd);
    } catch {
      mcp = null;
    }
    const history = ctx.store.getMessages(sessionId);
    const userMessage = buildUserMessage(jobReportPrompt({ title, status, summary, stopReason }), [], 'job');
    const messages = await composeAgentMessages({ ctx, cwd, mode, history, userMessage, sessionRecord: session });
    ctx.store.addMessage(sessionId, userMessage);
    const prefixLength = messages.length;

    const autoApprove = ctx.isAutoApprove(sessionId);
    const onAsk = autoApprove
      ? undefined
      : async (name, args) => {
          const askId = randomUUID();
          emit('permission', { askId, sessionId, name, args });
          const allow = await ctx.approvals.ask(askId, { sessionId, name, args });
          emit('permission_resolved', { askId, allow });
          return allow;
        };

    const local = createTools({
      root: cwd,
      enabled: mode.tools ?? undefined,
      permissions: ctx.effectivePermissions(),
      writeExtensions: mode.writeExtensions,
      yes: autoApprove,
      onAsk,
      mcp,
      mcpMode: ctx.effectiveMcpMode(),
      mcpPinned: ctx.effectiveMcpPinned(),
      signal,
      onImage: (req) => generateImage(ctx, req),
    });
    const admin = ctx.agentTools;
    const projectPlugins = await ctx.getPlugins(cwd);
    const exposeAdmin = !mode.tools;
    // Sin `jobs`: el turno de reporte **no** puede lanzar trabajos en segundo
    // plano. Si pudiera, un trabajo que dispara un reporte que lanza un trabajo
    // seria un bucle que se paga solo.
    const tasks = createSubagentTool(ctx, {
      sessionId,
      cwd,
      providerId,
      model,
      parentMode: mode,
      effort: ctx.effectiveEffort?.() ?? '',
      agents: enabledAgents(ctx, cwd),
      permissions: ctx.effectivePermissions(),
      mcp,
      mcpMode: ctx.effectiveMcpMode(),
      mcpPinned: ctx.effectiveMcpPinned(),
      signal,
      exclude: admin.definitions.map((d) => d.function.name),
      emit,
      autoApprove,
      onAsk,
      maxTokens: ctx.effectiveMaxTokens?.() || 0,
      maxDurationMs: ctx.effectiveMaxDurationMs?.() || 0,
      stallWarnMs: ctx.config.stallWarnMs,
      jobs: null,
      turn: { count: 0 },
    });
    const { definitions, execute } = combineToolset({
      local,
      admin,
      tasks,
      plugins: exposeAdmin ? projectPlugins : null,
      exposeAdmin,
      approve: autoApprove ? async () => true : onAsk,
    });
    const { provider, config } = resolveProviderFor(ctx, providerId);

    emit('start', { sessionId, provider: providerId, model, mode: mode.id, cwd, report: true, say: 'Aviso de un trabajo terminado.' });
    const result = await runAgent({
      provider,
      config,
      model,
      messages,
      tools: definitions,
      execute,
      toolContext: { cwd, sessionId },
      onLifecycle: createRulesInjector({ cwd, patterns: ctx.config.rules ?? [] }) ?? undefined,
      redactExtra: ctx.secretExtra?.() ?? [],
      signal,
      maxRounds: Math.min(REPORT_MAX_ROUNDS, ctx.effectiveMaxRounds?.() || REPORT_MAX_ROUNDS),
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
    ctx.store.addMessages(
      sessionId,
      result.messages.slice(prefixLength).map((m) => ({ ...m, channel: 'job' }))
    );
    emit('done', {
      sessionId,
      content: result.content ?? '',
      rounds: result.rounds ?? 0,
      stopReason: result.stopReason ?? 'end_turn',
      wrappedUp: result.wrappedUp === true,
      tokens: result.usage ?? null,
      report: true,
    });
    return { ok: true };
  } catch (error) {
    const message = String(error?.message ?? error);
    if (error?.name === 'AbortError') emit('aborted', { report: true });
    else emit('error', { message, report: true });
    return { ok: false, error: message };
  } finally {
    ctx.runs.finish(sessionId);
  }
}
