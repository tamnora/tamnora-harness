// El turno del agente en Telegram: armar las tools, correr el run y editar el
// mensaje con el progreso. También el resumen de la conversación.

import { randomUUID } from 'node:crypto';
import {
  runAgent,
  createTools,
  resolveMode,
  runObjective,
  buildAttemptMessages,
} from '../../core.js';
import { resolveExistingDir } from '../../workspace.js';
import {
  combineToolset,
  composeAgentMessages,
  buildUserMessage,
  resolveProviderFor,
  toolCallPayload,
} from '../../agentRun.js';
import { createRulesInjector } from '../../rules.js';
import { edit, send, tg } from './api.js';
import { completionFooter, projectTag } from './text.js';
import { permissionMessage, permissionKeyboard } from './permissions.js';
import { enviarCaptura, enviarNotaDeVoz } from './media.js';
import { generateImage } from '../../imagegen.js';
import { activeSessionId, projectLabel, sendProjectPicker } from './projects.js';
import { createObjectiveVerifier, objectiveBackoff } from '../../objectives.js';
import {
  objectiveForSession,
  objectiveReply,
  objectiveView,
  saveObjectiveReport,
} from '../../objectiveTurn.js';

const RESUME_INSTRUCTION =
  'Resumí la conversación para la persona: qué se pidió, qué se hizo, decisiones tomadas, archivos o comandos relevantes y el estado actual. Sé claro y conciso, en español, sin markdown pesado.';

/** Resumen de la conversación de una sesión (sin tocar el historial). */
export async function resumirSesion(T, sessionId) {
  const messages = T.ctx.store.getMessages(sessionId);
  if (!messages.length) throw new Error('La conversación está vacía.');
  const session = T.ctx.store.getSession(sessionId);
  const providerId = session?.provider || T.ctx.effectiveProviderId();
  const model = session?.model || T.ctx.effectiveModel();
  if (!model) throw new Error('Falta el modelo.');
  const transcript = messages
    .map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`)
    .join('\n');
  const { provider, config } = resolveProviderFor(T.ctx, providerId);
  const result = await runAgent({
    provider,
    config,
    model,
    messages: [
      { role: 'system', content: RESUME_INSTRUCTION },
      { role: 'user', content: transcript.slice(0, 60000) },
    ],
    tools: [],
  });
  const summary = result.content?.trim();
  if (!summary) throw new Error('El modelo no devolvió un resumen.');
  return { summary };
}

export async function run(T, chatId, input, images = []) {
  const sessionId = activeSessionId(T, chatId);
  if (!sessionId) {
    T.pendingInputs.set(String(chatId), { input, images });
    return sendProjectPicker(T, chatId);
  }
  // Dos runs sobre la misma sesion escriben el mismo historial a la vez: si la
  // consola ya tiene un turno en curso ahi, Telegram no arranca otro (la consola
  // si rechaza con 409 el caso inverso, pero Telegram corre por su cuenta).
  if (T.ctx.runs?.isActive?.(sessionId)) {
    return send(
      T,
      chatId,
      'Esta sesión tiene un turno en curso en la consola. Esperá a que termine (o detenelo con el botón de parar) y volvé a escribirme.'
    );
  }

  const session = T.ctx.store.getSession(sessionId);
  const providerId = session.provider || T.ctx.effectiveProviderId();
  const model = session.model || T.ctx.effectiveModel();
  if (!model) {
    await send(T, chatId, 'Falta el modelo. Usá /model <id> o configurá uno en Ajustes.');
    return;
  }
  const mode = resolveMode(T.ctx.effectiveMode());
  const cwd = resolveExistingDir(session.cwd || T.ctx.cwd);
  const history = T.ctx.store.getMessages(sessionId);

  let mcp = null;
  try {
    mcp = await T.ctx.getMcp(cwd);
  } catch {
    mcp = null;
  }

  const onAsk = async (name, args) => {
    // "Permitir todo" activa el auto-approve de la sesión (compartido con la
    // consola): a partir de ahí no se vuelve a preguntar.
    if (T.ctx.isAutoApprove?.(sessionId)) return true;
    const askId = randomUUID();
    T.askSessions.set(askId, sessionId);
    await send(T, chatId, permissionMessage(projectLabel(session), name, args), {
      reply_markup: permissionKeyboard(askId),
    });
    return T.ctx.approvals.ask(askId, { sessionId, name, args });
  };

  const local = createTools({
    root: cwd,
    enabled: mode.tools ?? undefined,
    permissions: T.ctx.effectivePermissions?.() ?? T.ctx.config?.permissions ?? {},
    yes: false,
    onAsk,
    mcp,
    mcpMode: T.ctx.effectiveMcpMode(),
    mcpPinned: T.ctx.effectiveMcpPinned(),
    onImage: (req) => generateImage(T.ctx, req),
  });
  const exposeAdmin = !mode.tools;
  const admin = T.ctx.agentTools;
  const projectPlugins = (await T.ctx.getPlugins?.(cwd)) ?? null;
  const { definitions, execute } = combineToolset({
    local,
    admin,
    plugins: exposeAdmin ? projectPlugins : null,
    exposeAdmin,
    approve: onAsk,
  });
  const { provider, config } = resolveProviderFor(T.ctx, providerId);
  const userMessage = buildUserMessage(input, images, 'telegram');
  // `sessionRecord` es lo que aporta `meta.summary`/`meta.summaryCursor`: sin el,
  // Telegram ignoraba el resumen de compactacion y releia el historial entero.
  const messages = await composeAgentMessages({ ctx: T.ctx, cwd, mode, history, userMessage, sessionRecord: session });

  const controller = new AbortController();
  const startedAt = Date.now();
  const message = await send(T, chatId, '.');
  // Registrar el turno en el runManager hace que la consola lo vea como "corriendo"
  // y que /api/chat rechace un mensaje concurrente sobre la misma sesion. Es la
  // unica puerta atomica: entre el guard temprano y aca hubo awaits (MCP, historial).
  const registrado = T.ctx.runs?.start?.(sessionId) ?? null;
  if (T.ctx.runs && !registrado) {
    mcp?.close?.();
    await edit(
      T,
      chatId,
      message.message_id,
      'Esta sesión tiene un turno en curso en la consola. Esperá a que termine y volvé a escribirme.',
    );
    return;
  }
  T.controllers.set(String(chatId), controller);
  T.ownSessions.add(sessionId);
  let full = '';
  let activity = '';
  let lastEdit = 0;

  const render = () => {
    const body = full.trim();
    const suffix = activity ? `\n\n- ${activity}` : '';
    return `${body || '.'}${suffix}`;
  };

  try {
    await tg(T.token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => null);
    // Un intento = un turno. Con objetivo (y en modo Autonomo) `runObjective` lo
    // repite hasta que los criterios pasan; sin objetivo corre una sola vez.
    const attempt = async (extra = []) => {
      const result = await runAgent({
        provider,
        config,
        model,
        messages: extra.length ? [...messages, ...extra] : messages,
        tools: definitions,
        execute,
        toolContext: { cwd, sessionId },
        onLifecycle: createRulesInjector({ cwd, patterns: T.ctx.config.rules ?? [] }) ?? undefined,
        redactExtra: T.ctx.secretExtra?.() ?? [],
        signal: controller.signal,
        maxRounds: T.ctx.effectiveMaxRounds?.() ?? T.ctx.config.maxRounds,
        maxTokens: T.ctx.effectiveMaxTokens?.() ?? 0,
        maxDurationMs: T.ctx.effectiveMaxDurationMs?.() ?? 0,
        maxOutputTokens: T.ctx.effectiveMaxOutputTokens?.() ?? T.ctx.config.maxOutputTokens ?? 0,
        promptCaching: T.ctx.effectivePromptCaching?.() ?? T.ctx.config.promptCaching === true,
        reasoningEffort: T.ctx.effectiveEffort?.() ?? '',
        onEvent(event) {
          if (event.type === 'text') {
            full = event.full;
          } else if (event.type === 'tool_call') {
            activity = `${event.name} ${toolCallPayload(event).summary}`.trim();
            if (event.name === 'speak') {
              enviarNotaDeVoz(T, chatId, event.args?.texto, {
                voice: event.args?.voice,
                rate: event.args?.rate,
                pitch: event.args?.pitch,
              });
            }
          } else if (event.type === 'tool_result') {
            activity = `${event.name} V`;
            if (event.name === 'screenshot' && event.meta?.screenshot?.name) {
              enviarCaptura(T, chatId, event.meta.screenshot.name, event.meta.screenshot.url);
            }
            if (event.name === 'generate_image' && event.meta?.image?.name) {
              enviarCaptura(T, chatId, event.meta.image.name, event.meta.image.prompt);
            }
          } else {
            return;
          }
          const now = Date.now();
          if (now - lastEdit > 1200) {
            lastEdit = now;
            edit(T, chatId, message.message_id, render());
          }
        },
      });
      // `messages.length - 1` y no `messages.length`: el ultimo elemento de
      // `messages` es el mensaje del usuario, y el slice lo estaba descartando.
      // Por eso las sesiones de Telegram quedaban con la respuesta pero sin la
      // pregunta, y el modelo no veia lo que se le habia pedido en el turno
      // anterior. `extra` son los mensajes del objetivo y no van al historial.
      const nuevas = result.messages.slice(messages.length - 1 + extra.length);
      T.ctx.store.addMessages(
        sessionId,
        nuevas.map((m) => ({ ...m, channel: 'telegram' }))
      );
      return { result, nuevas };
    };

    const objective = objectiveForSession(session, mode.id);
    let result;
    let nuevas;
    let outcome = null;
    if (objective) {
      outcome = await runObjective({
        objective,
        ...objectiveBackoff(T.ctx.config),
        runAttempt: async ({ attempt: n, report }) => {
          const run = await attempt(buildAttemptMessages(objective, { attempt: n, report }).map((m) => m.content));
          return run.result;
        },
        // El permiso de los criterios se pregunta por Telegram con los mismos
        // botones que el resto de las tools.
        verify: createObjectiveVerifier({
          root: cwd,
          approve: onAsk,
          permissions: T.ctx.effectivePermissions(),
          signal: controller.signal,
        }),
        signal: controller.signal,
        onEvent(event) {
          // El avance de la verificacion se ve en el mismo mensaje que el turno.
          if (event.type === 'verify') {
            activity = `verificación intento ${event.attempt}: ${event.ok ? 'cumplido' : 'falla'}`;
            edit(T, chatId, message.message_id, render());
          }
        },
      });
      result = outcome.lastRun ?? {};
      nuevas = [];
      saveObjectiveReport(T.ctx.store, sessionId, objectiveView(objective, outcome), 'telegram');
    } else {
      ({ result, nuevas } = await attempt());
    }
    const toolCalls = nuevas.filter((m) => m.role === 'tool').length;
    const durationMs = Date.now() - startedAt;
    let body = result.content?.trim() || full.trim();
    if (objective && outcome?.report) body = objectiveReply(body, outcome.report);
    if (!body) {
      if (result.stopReason === 'no_progress') {
        body = '✓ El agente se quedó repitiendo las mismas herramientas sin avanzar.';
      } else if (result.stopReason === 'budget') {
        body = '✓ El agente alcanzó el presupuesto de tokens/tiempo sin respuesta final.';
      } else if (result.stopReason === 'max_rounds') {
        body = `✓ El agente alcanzó el máximo de rondas (${result.rounds}) sin respuesta final.${
          toolCalls ? ` Hizo ${toolCalls} herramientas.` : ''
        }`;
      } else if (toolCalls) {
        body = 'V El agente terminó sus herramientas, pero no devolvió un mensaje final.';
      } else {
        body = '(sin texto)';
      }
    }
    const footer = completionFooter(
      outcome?.stopReason ?? result.stopReason,
      result.rounds,
      toolCalls,
      durationMs,
      projectLabel(session)
    );
    await edit(
      T,
      chatId,
      message.message_id,
      `${projectTag(projectLabel(session))} ${body}\n\n- ${footer}\n\n${projectTag(projectLabel(session))}`,
    );
    T.ctx.store.touchSession(sessionId, { provider: providerId, model });
  } catch (error) {
    await edit(
      T,
      chatId,
      message.message_id,
      `${projectTag(projectLabel(session))} ${error?.name === 'AbortError' ? 'Cancelado.' : `Error: ${error?.message ?? error}`}\n\n${projectTag(projectLabel(session))}`,
    );
  } finally {
    T.controllers.delete(String(chatId));
    T.ownSessions.delete(sessionId);
    if (registrado) T.ctx.runs.finish(sessionId);
    mcp?.close?.();
  }
}

