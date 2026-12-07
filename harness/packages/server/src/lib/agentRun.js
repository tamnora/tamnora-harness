// Pedazos compartidos del scaffolding "correr un agente" (chat HTTP, Telegram,
// subagentes). La creacion de tools y el onEvent de cada canal siguen siendo
// propios (los canales de salida son distintos); lo combinable vive aca.

import { summarizeToolCall, previewToolResult, liveHistory, buildCapabilitiesBlock } from './core.js';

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
export function combineToolset({ local, admin = null, tasks = null, plugins = null, exposeAdmin = false, approve = null }) {
  const adminAllowed = (name) => Boolean(admin?.handles(name)) && (exposeAdmin || admin.readOnly?.has(name));
  const definitions = [
    ...local.definitions,
    ...(admin ? admin.definitions.filter((d) => adminAllowed(d.function.name)) : []),
    ...(tasks ? tasks.definitions : []),
    ...(plugins ? plugins.definitions : []),
  ];
  const execute = (name, args, context = {}) => {
    if (tasks?.handles(name)) return tasks.execute(name, args);
    if (adminAllowed(name)) return admin.execute(name, args, { approve, ...context });
    if (plugins?.handles(name)) return plugins.execute(name, args, { approve, ...context });
    return local.execute(name, args, context);
  };
  return { definitions, execute };
}

/**
 * Combina varios handlers de `onLifecycle` en uno: los corre a todos y concatena
 * los `inject` que devuelvan (reglas por path, más tarde hooks).
 */
export function combineLifecycle(handlers = []) {
  const active = handlers.filter(Boolean);
  if (!active.length) return null;
  return async function onLifecycle(event) {
    const injects = [];
    for (const handler of active) {
      const out = await Promise.resolve()
        .then(() => handler(event))
        .catch((error) => {
          // El run no se corta por un handler, pero el fallo no puede ser
          // invisible: sin esto un hook/regla roto desaparece sin rastro.
          process.stderr.write(`tamnora: handler de ciclo de vida falló: ${error?.message ?? error}\n`);
          return undefined;
        });
      if (out && typeof out === 'object' && typeof out.inject === 'string' && out.inject.trim()) {
        injects.push(out.inject);
      }
    }
    return injects.length ? { inject: injects.join('\n\n') } : undefined;
  };
}

/** Resuelve proveedor + config con la API key almacenada. */
export function resolveProviderFor(ctx, providerId, extra = {}) {
  return ctx.resolveProvider({
    ...ctx.providerSettings(providerId),
    apiKey: ctx.apiKeyFor(providerId),
    ...extra,
  });
}

/**
 * Mensaje del usuario para el turno. `channel` marca de donde vino (lo persiste
 * `addMessage`): asi la consola puede distinguir un mensaje escrito por Telegram
 * de uno escrito en el chat, aunque compartan la misma sesion.
 */
export function buildUserMessage(input, images = [], channel = '') {
  const mark = channel ? { channel } : {};
  if (images.length) {
    return {
      role: 'user',
      content: [
        { type: 'text', text: input },
        ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
      ],
      ...mark,
    };
  }
  return { role: 'user', content: input, ...mark };
}

/**
 * Arma el array de mensajes del turno: system prompt (con el del modo) +
 * resumen de la sesion + historial + mensaje del usuario.
 */
export async function composeAgentMessages({ ctx, cwd, mode, history = [], userMessage, sessionRecord = null }) {
  const basePrompt = await ctx.systemPromptFor(cwd, {
    // El bloque de capacidades depende del modo: en Plan/Voz no se prometen
    // tools de administracion que no estan expuestas.
    capabilityText: () => buildCapabilitiesBlock({ mode: mode.id, plugins: ctx.pluginsEnabled?.(cwd) ?? false }),
  });
  const summary = sessionRecord?.meta?.summary;
  // Historial vigente: sin el asesor y sin lo ya resumido (si hay cursor).
  const live = liveHistory(history, sessionRecord?.meta?.summaryCursor ?? null);
  return [
    { role: 'system', content: mode.systemPrompt ? `${basePrompt}\n\n${mode.systemPrompt}` : basePrompt },
    ...(summary ? [{ role: 'system', content: `Resumen de la conversación anterior:\n${summary}` }] : []),
    ...live,
    userMessage,
  ];
}
