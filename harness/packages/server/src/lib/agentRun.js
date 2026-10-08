// Pedazos compartidos del scaffolding "correr un agente" (chat HTTP, Telegram,
// subagentes). La creacion de tools y el onEvent de cada canal siguen siendo
// propios (los canales de salida son distintos); lo combinable vive aca.

import { summarizeToolCall, previewToolResult } from './core.js';

const FAILED_RE = /^Error|^Permiso denegado/i;

/** Payload estandar de un tool_result para eventos SSE: preview + failed (+ meta). */
export function toolResultPayload(event) {
  const { preview, truncated } = previewToolResult(event.name, event.result);
  return { preview, truncated, failed: FAILED_RE.test(String(event.result)), meta: event.meta };
}

export function toolCallPayload(event) {
  return { id: event.id, name: event.name, args: event.args, summary: summarizeToolCall(event.name, event.args) };
}

/**
 * Combina tools locales + admin + subagentes en un toolset unificado.
 * `approve` es el callback de aprobacion de las tools de administraación.
 */
export function combineToolset({ local, admin = null, tasks = null, exposeAdmin = false, approve = null }) {
  const definitions = [
    ...local.definitions,
    ...(exposeAdmin && admin ? admin.definitions : []),
    ...(tasks ? tasks.definitions : []),
  ];
  const execute = (name, args, context) => {
    if (tasks?.handles(name)) return tasks.execute(name, args);
    if (exposeAdmin && admin?.handles(name)) {
      return admin.execute(name, args, approve ? { approve } : undefined);
    }
    return local.execute(name, args, context);
  };
  return { definitions, execute };
}

/** Resuelve proveedor + config con la API key almacenada. */
export function resolveProviderFor(ctx, providerId, extra = {}) {
  return ctx.resolveProvider({
    ...ctx.providerSettings(providerId),
    apiKey: ctx.apiKeyFor(providerId),
    ...extra,
  });
}

/** Mensaje del usuario, multinodal si hay imagenes (data URLs). */
export function buildUserMessage(input, images = []) {
  if (images.length) {
    return {
      role: 'user',
      content: [
        { type: 'text', text: input },
        ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
      ],
    };
  }
  return { role: 'user', content: input };
}

/**
 * Arma el array de mensajes del turno: system prompt (con el del modo) +
 * objetivo/resumen de la sesion + historial + mensaje del usuario.
 */
export async function composeAgentMessages({ ctx, cwd, mode, history = [], userMessage, sessionRecord = null }) {
  const basePrompt = await ctx.systemPromptFor(cwd);
  const goal = sessionRecord?.meta?.goal;
  const summary = sessionRecord?.meta?.summary;
  return [
    { role: 'system', content: mode.systemPrompt ? `${basePrompt}\n\n${mode.systemPrompt}` : basePrompt },
    ...(goal ? [{ role: 'system', content: `Objetivo de la sesión: ${goal}` }] : []),
    ...(summary ? [{ role: 'system', content: `Resumen de la conversación anterior:\n${summary}` }] : []),
    // El asesor no contamina el contexto del modelo: es una capa de comentario.
    ...history.filter((message) => message.name !== 'advisor'),
    userMessage,
  ];
}
