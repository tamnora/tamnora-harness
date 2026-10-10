// Prompt caching. `mode` es una capability del provider:
//  - 'anthropic': marca el system prompt con cache_control (OpenRouter y la capa
//    OpenAI-compatible de Anthropic aceptan bloques de contenido con cache_control).
//  - 'openai': expone una clave estable para el cacheo automático de prefijos.
// Es opt-in: sin `promptCaching` en la config, no se toca nada.

import { createHash } from 'node:crypto';

/** Clave estable (system + tools) para el cacheo automático de OpenAI. */
export function promptCacheKey(messages = [], tools = []) {
  const base = JSON.stringify([messages?.[0]?.content ?? '', tools ?? []]);
  return createHash('sha1').update(base).digest('hex').slice(0, 32);
}

/** Aplica las pistas de cache al body (muta y devuelve `body`). */
export function applyPromptCache(body, { mode = 'none' } = {}) {
  if (mode === 'anthropic' && Array.isArray(body.messages) && body.messages.length) {
    const first = body.messages[0];
    if (first?.role === 'system' && typeof first.content === 'string') {
      body.messages = [
        { ...first, content: [{ type: 'text', text: first.content, cache_control: { type: 'ephemeral' } }] },
        ...body.messages.slice(1),
      ];
    }
  } else if (mode === 'openai') {
    body.prompt_cache_key = promptCacheKey(body.messages, body.tools);
  }
  return body;
}
