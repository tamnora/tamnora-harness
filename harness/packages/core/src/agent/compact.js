// Compactación de contexto (auto-compact). La lógica de decisión es pura y
// testeable; la llamada al modelo para resumir vive en el server.

import { estimateTokens } from './context.js';

export const COMPACT_INSTRUCTION =
  'Resumí la conversación para poder continuar el trabajo sin el historial completo. ' +
  'Devolvé SOLO markdown, en español, conciso, sin introducción ni cierre, usando estas secciones ' +
  '(omití las que queden vacías): "## Estado" (dónde quedó el trabajo, en 1-3 frases), "## Decisiones", ' +
  '"## Archivos y cambios" (un bullet por archivo, con la forma `path: qué cambió`), "## Hallazgos" ' +
  '(causas, gotchas o descubrimientos relevantes) y "## Pendientes" (lo que falta o el próximo paso). ' +
  'Usá bullets "-" en las listas.';

export const SUMMARY_INSTRUCTION =
  'Resumí la conversación para la persona: qué se pidió, qué se hizo, decisiones tomadas, archivos o comandos relevantes y el estado actual. Sé claro y conciso, en español, sin markdown pesado.';

// Mensajes que existen para el usuario pero nunca entran al contexto del modelo:
// el asesor (capa de comentario), la marca de compactación (el resumen ya viaja
// aparte como `meta.summary`) y el resultado de la verificación de un objetivo
// (la consola lo dibuja como tarjeta; el informe ya va en la respuesta).
const NON_CONTEXT_NAMES = new Set(['advisor', 'compact', 'objective']);

/**
 * Historial vigente: sin los mensajes del asesor ni lo ya resumido (anterior al
 * cursor de compactación). Si el cursor no está (historial truncado), devuelve
 * todo para no perder contexto.
 */
export function liveHistory(history = [], cursor = null) {
  const filtered = history.filter((message) => !NON_CONTEXT_NAMES.has(message.name));
  if (!cursor) return filtered;
  const idx = filtered.findIndex((message) => message.id === cursor);
  return idx === -1 ? filtered : filtered.slice(idx + 1);
}

/**
 * Decide si conviene compactar, sobre el historial vigente. Puro (no llama al
 * modelo). Devuelve qué resumir, qué conservar y el cursor (id del último
 * mensaje resumido), o `null` si no hace falta.
 */
export function planCompaction(live, { contextTokens = 0, threshold = 0.75, keepLast = 8 } = {}) {
  if (!(contextTokens > 0)) return null;
  const keep = Math.max(0, Number(keepLast) || 0);
  if (!Array.isArray(live) || live.length <= keep + 2) return null;
  if (estimateTokens(live) < contextTokens * threshold) return null;
  const toSummarize = live.slice(0, live.length - keep);
  const cursor = toSummarize.at(-1)?.id;
  if (!cursor) return null;
  return { toSummarize, keep: live.slice(live.length - keep), cursor };
}
