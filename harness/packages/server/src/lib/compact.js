// Compactación de contexto: resumen no destructivo, compactación manual
// (/compact) y auto-compactación antes de armar el prompt de un turno.

import { runAgent, liveHistory, planCompaction, COMPACT_INSTRUCTION, SUMMARY_INSTRUCTION } from './core.js';

export { COMPACT_INSTRUCTION, SUMMARY_INSTRUCTION };

function transcript(messages) {
  return messages
    .map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`)
    .join('\n');
}

function providerFor(ctx, session) {
  const providerId = session.provider || ctx.effectiveProviderId();
  const model = session.model || ctx.effectiveModel();
  if (!model) return { error: 'Falta el modelo para resumir.', status: 400 };
  const { provider, config } = ctx.resolveProvider({
    ...ctx.providerSettings(providerId),
    apiKey: ctx.apiKeyFor(providerId),
  });
  return { provider, config, model };
}

/** Corre una consulta de resumen sobre `messages` (opcionalmente con el resumen previo). */
async function summarize(ctx, session, messages, instruction, previous) {
  const resolved = providerFor(ctx, session);
  if (resolved.error) return null;
  const parts = [];
  if (previous) parts.push(`RESUMEN PREVIO:\n${previous}`);
  parts.push(`CONVERSACIÓN:\n${transcript(messages).slice(0, 60000)}`);
  try {
    const result = await runAgent({
      provider: resolved.provider,
      config: resolved.config,
      model: resolved.model,
      messages: [
        { role: 'system', content: instruction },
        { role: 'user', content: parts.join('\n\n') },
      ],
      tools: [],
    });
    return result.content?.trim() || null;
  } catch {
    return null;
  }
}

/** Resumen no destructivo de toda la sesión (no toca el historial). */
export async function summarizeSession(ctx, session, instruction) {
  const messages = liveHistory(ctx.store.getMessages(session.id));
  if (!messages.length) return { error: 'La sesión no tiene mensajes para resumir.', status: 400 };
  const resolved = providerFor(ctx, session);
  if (resolved.error) return resolved;
  ctx.dispatchHooks?.(session.cwd || ctx.cwd, { type: 'session.compacting', sessionId: session.id, messages: messages.length });
  const summary = await summarize(ctx, session, messages, instruction);
  if (!summary) return { error: 'El modelo no devolvió un resumen.', status: 502 };
  ctx.dispatchHooks?.(session.cwd || ctx.cwd, { type: 'session.compacted', sessionId: session.id, summary });
  return { summary };
}

/**
 * Compactación manual (/compact): resume el historial vigente y manda al modelo
 * `meta.summary` + lo posterior al corte (`meta.summaryCursor`).
 *
 * A diferencia de la auto-compactación, deja una **marca visible** (un mensaje
 * `name:'compact'`) en el punto del corte, para que la consola siga mostrando el
 * historial completo en pantalla sin perderlo. Ese mensaje no entra al contexto
 * del modelo (`liveHistory` lo excluye; el resumen ya viaja como system).
 */
export async function compactSession(ctx, session) {
  const messages = ctx.store.getMessages(session.id);
  const live = liveHistory(messages, session.meta?.summaryCursor ?? null);
  if (!live.length) return { error: 'La sesión no tiene mensajes para compactar.', status: 400 };
  const resolved = providerFor(ctx, session);
  if (resolved.error) return resolved;
  ctx.dispatchHooks?.(session.cwd || ctx.cwd, { type: 'session.compacting', sessionId: session.id, messages: live.length });
  const summary = await summarize(ctx, session, live, COMPACT_INSTRUCTION, session.meta?.summary);
  if (!summary) return { error: 'El modelo no devolvió un resumen.', status: 502 };
  const cursor = live.at(-1)?.id ?? null;
  ctx.store.addMessage(session.id, { role: 'assistant', name: 'compact', mode: 'compact', content: summary });
  ctx.store.touchSession(session.id, { meta: { summary, summaryCursor: cursor } });
  ctx.dispatchHooks?.(session.cwd || ctx.cwd, { type: 'session.compacted', sessionId: session.id, summary });
  return { summary, cursor };
}

/**
 * Auto-compactación: si el historial vigente supera el umbral del contexto,
 * resume lo viejo y lo reemplaza por `meta.summary` + `meta.summaryCursor`.
 * Devuelve `{ summary, cursor, summarized }` o `null` si no hace falta.
 */
export async function maybeAutoCompact(ctx, session, history, { contextTokens } = {}) {
  const cfg = ctx.config.compact ?? {};
  if (cfg.enabled === false) return null;
  const threshold = Number(cfg.threshold) > 0 && Number(cfg.threshold) < 1 ? Number(cfg.threshold) : 0.75;
  const keepLast = Number.isFinite(Number(cfg.keepLast)) ? Number(cfg.keepLast) : 8;
  const live = liveHistory(history, session.meta?.summaryCursor ?? null);
  const plan = planCompaction(live, { contextTokens, threshold, keepLast });
  if (!plan) return null;
  ctx.dispatchHooks?.(session.cwd || ctx.cwd, { type: 'session.compacting', sessionId: session.id, auto: true, messages: plan.toSummarize.length });
  const summary = await summarize(ctx, session, plan.toSummarize, COMPACT_INSTRUCTION, session.meta?.summary);
  if (!summary) return null;
  ctx.store.touchSession(session.id, { meta: { summary, summaryCursor: plan.cursor } });
  ctx.dispatchHooks?.(session.cwd || ctx.cwd, { type: 'session.compacted', sessionId: session.id, auto: true, summary });
  return { summary, cursor: plan.cursor, summarized: plan.toSummarize.length };
}
