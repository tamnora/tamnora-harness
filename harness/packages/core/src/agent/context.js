/**
 * Estimacion y recorte de contexto. Sin tokenizador real: aproximacion por
 * caracteres (4 por token), suficiente para mantener las sesiones dentro del
 * limite del modelo.
 */

const CHARS_PER_TOKEN = 4;
const TOOL_KEEP_CHARS = 800;

function contentLength(content) {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) {
    return content.reduce((sum, part) => sum + (typeof part?.text === 'string' ? part.text.length : 200), 0);
  }
  return 0;
}

export function estimateTokens(messages) {
  let chars = 0;
  for (const message of messages) {
    chars += contentLength(message.content);
    if (message.tool_calls) chars += JSON.stringify(message.tool_calls).length;
    if (message.name) chars += message.name.length;
  }
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/**
 * Devuelve una copia recortada de `messages` que entra en `maxTokens`:
 *  1. acorta el contenido de tool-results viejos;
 *  2. si hace falta, descarta los grupos mas antiguos (assistant + sus tools),
 *     sin tocar el primer mensaje (system) ni los ultimos `keepLast`.
 *
 * @returns {{messages: object[], trimmed: number, dropped: number}}
 */
export function trimContext(messages, { maxTokens, keepLast = 8 } = {}) {
  if (!(maxTokens > 0) || !Array.isArray(messages) || messages.length === 0) {
    return { messages, trimmed: 0, dropped: 0 };
  }
  if (estimateTokens(messages) <= maxTokens) return { messages, trimmed: 0, dropped: 0 };

  const out = messages.map((message) => ({ ...message }));
  let trimmed = 0;
  const cutoff = Math.max(1, out.length - keepLast);
  for (let i = 1; i < cutoff; i++) {
    const message = out[i];
    if (message.role === 'tool' && typeof message.content === 'string' && message.content.length > TOOL_KEEP_CHARS) {
      out[i] = { ...message, content: `${message.content.slice(0, TOOL_KEEP_CHARS)}\n…[recortado por contexto]` };
      trimmed += 1;
    }
  }
  if (estimateTokens(out) <= maxTokens) return { messages: out, trimmed, dropped: 0 };

  let dropped = 0;
  while (estimateTokens(out) > maxTokens && out.length > keepLast + 1) {
    const first = out[1];
    let end = 2;
    if (first.role === 'assistant' && Array.isArray(first.tool_calls)) {
      while (end < out.length && out[end].role === 'tool') end += 1;
    }
    if (out.length - (end - 1) < keepLast) break;
    out.splice(1, end - 1);
    dropped += end - 1;
  }
  return { messages: out, trimmed, dropped };
}
