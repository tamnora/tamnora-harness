// El turno del agente por correo: correr el run y responder el mail. A
// diferencia de Telegram no hay mensaje que editar en vivo: se contesta cuando
// el turno termina (el progreso queda en la consola).

import { randomUUID } from 'node:crypto';
import { runAgent, createTools, resolveMode, runObjective, buildAttemptMessages } from '../../core.js';
import { resolveExistingDir } from '../../workspace.js';
import { combineToolset, composeAgentMessages, buildUserMessage, resolveProviderFor } from '../../agentRun.js';
import { createRulesInjector } from '../../rules.js';
import { generateImage } from '../../imagegen.js';
import { createObjectiveVerifier, objectiveBackoff } from '../../objectives.js';
import { objectiveForSession, objectiveReply, objectiveView, saveObjectiveReport } from '../../objectiveTurn.js';
import { completionFooter, describePermission, projectTag } from '../telegram/text.js';

export function replySubject(subject) {
  const value = String(subject ?? '').trim();
  if (!value) return 'Re: tamnora';
  return /^re:/i.test(value) ? value : `Re: ${value}`;
}

function projectLabel(session) {
  const cwd = session?.cwd || '';
  return cwd ? cwd.split(/[\\/]/).filter(Boolean).pop() ?? '' : 'sin carpeta';
}

export async function runTurn(E, { sessionId, addr, mail, input }) {
  const ctx = E.ctx;
  const session = ctx.store.getSession(sessionId);
  const providerId = session.provider || ctx.effectiveProviderId();
  const model = session.model || ctx.effectiveModel();
  const subject = replySubject(mail.subject);
  const project = projectLabel(session);
  const thread = { inReplyTo: mail.messageId, references: mail.references };

  if (!model) {
    await E.sendMail(addr, subject, 'Falta el modelo: configuralo en Ajustes de la consola y volvé a escribir.', thread);
    return;
  }

  const mode = resolveMode(ctx.effectiveMode());
  const cwd = resolveExistingDir(session.cwd || ctx.cwd);
  const history = ctx.store.getMessages(sessionId);

  let mcp = null;
  try {
    mcp = await ctx.getMcp(cwd);
  } catch {
    mcp = null;
  }

  // Sin botones, el permiso se pide por correo: la respuesta "SI"/"NO" la
  // resuelve el canal (`resolveApproval` en email.js) mientras el run espera.
  const onAsk = async (name, args) => {
    if (ctx.isAutoApprove?.(sessionId)) return true;
    const askId = randomUUID();
    const { action, detail } = describePermission(name, args);
    const body = [
      `${projectTag(project)} El agente quiere ${action}.`,
      detail ? `\n${detail}` : '',
      '\nRespondé SI para permitir o NO para denegar (el pedido vence en 5 minutos).',
    ]
      .filter(Boolean)
      .join('\n');
    await E.sendMail(addr, `Permiso: ${action}`, body, thread).catch((error) => E.log(`email: ${error?.message ?? error}`));
    return ctx.approvals.ask(askId, { sessionId, name, args });
  };

  const local = createTools({
    root: cwd,
    enabled: mode.tools ?? undefined,
    permissions: ctx.effectivePermissions?.() ?? ctx.config?.permissions ?? {},
    yes: false,
    onAsk,
    mcp,
    mcpMode: ctx.effectiveMcpMode(),
    mcpPinned: ctx.effectiveMcpPinned(),
    onImage: (req) => generateImage(ctx, req),
  });
  const exposeAdmin = !mode.tools;
  const projectPlugins = (await ctx.getPlugins?.(cwd)) ?? null;
  const { definitions, execute } = combineToolset({
    local,
    admin: ctx.agentTools,
    plugins: exposeAdmin ? projectPlugins : null,
    exposeAdmin,
    approve: onAsk,
  });
  const { provider, config } = resolveProviderFor(ctx, providerId);
  const userMessage = buildUserMessage(input, [], 'email');
  const messages = await composeAgentMessages({ ctx, cwd, mode, history, userMessage, sessionRecord: session });

  const controller = new AbortController();
  const startedAt = Date.now();
  const registrado = ctx.runs?.start?.(sessionId) ?? null;
  if (ctx.runs && !registrado) {
    mcp?.close?.();
    await E.sendMail(addr, subject, 'Esta sesión ya tiene un turno en curso. Esperá a que termine y volvé a escribir.', thread);
    return;
  }
  E.controllers.set(sessionId, controller);
  E.ownSessions.add(sessionId);
  let full = '';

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
      signal: controller.signal,
      maxRounds: ctx.effectiveMaxRounds?.() ?? ctx.config.maxRounds,
      maxTokens: ctx.effectiveMaxTokens?.() ?? 0,
      maxDurationMs: ctx.effectiveMaxDurationMs?.() ?? 0,
      maxOutputTokens: ctx.effectiveMaxOutputTokens?.() ?? ctx.config.maxOutputTokens ?? 0,
      promptCaching: ctx.effectivePromptCaching?.() ?? ctx.config.promptCaching === true,
      reasoningEffort: ctx.effectiveEffort?.() ?? '',
      onEvent(event) {
        if (event.type === 'text') full = event.full;
      },
    });
    const nuevas = result.messages.slice(messages.length - 1 + extra.length);
    ctx.store.addMessages(
      sessionId,
      nuevas.map((m) => ({ ...m, channel: 'email' }))
    );
    return { result, nuevas };
  };

  try {
    const objective = objectiveForSession(session, mode.id);
    let result;
    let nuevas;
    let outcome = null;
    if (objective) {
      outcome = await runObjective({
        objective,
        ...objectiveBackoff(ctx.config),
        runAttempt: async ({ attempt: n, report }) => {
          const done = await attempt(buildAttemptMessages(objective, { attempt: n, report }).map((m) => m.content));
          return done.result;
        },
        verify: createObjectiveVerifier({
          root: cwd,
          approve: onAsk,
          permissions: ctx.effectivePermissions(),
          signal: controller.signal,
        }),
        signal: controller.signal,
      });
      result = outcome.lastRun ?? {};
      nuevas = [];
      saveObjectiveReport(ctx.store, sessionId, objectiveView(objective, outcome), 'email');
    } else {
      ({ result, nuevas } = await attempt());
    }
    const toolCalls = nuevas.filter((m) => m.role === 'tool').length;
    const durationMs = Date.now() - startedAt;
    let body = result.content?.trim() || full.trim();
    if (objective && outcome?.report) body = objectiveReply(body, outcome.report);
    if (!body) body = '(sin texto)';
    const footer = completionFooter(outcome?.stopReason ?? result.stopReason, result.rounds, toolCalls, durationMs, project);
    ctx.store.touchSession(sessionId, { provider: providerId, model });
    await E.sendMail(
      addr,
      subject,
      `${projectTag(project)} ${body}\n\n- ${footer}\n\n${projectTag(project)}`,
      thread
    );
  } catch (error) {
    const text =
      error?.name === 'AbortError'
        ? 'Cancelado.'
        : `Error: ${error?.message ?? error}`;
    await E.sendMail(addr, subject, `${projectTag(project)} ${text}\n\n${projectTag(project)}`, thread).catch(() => {});
  } finally {
    E.controllers.delete(sessionId);
    E.ownSessions.delete(sessionId);
    if (registrado) ctx.runs.finish(sessionId);
    mcp?.close?.();
  }
}
