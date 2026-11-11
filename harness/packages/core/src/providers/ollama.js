import { readNDJSON } from './stream.js';
import { applyReasoningEffort } from './reasoning.js';
import { modelCapabilities } from './capabilities.js';
import { joinUrl, providerError, providerFetch, sortModels } from './utils.js';

const OLLAMA_BASE_URL = 'http://localhost:11434';

function toOllamaModel(model) {
  const id = model.name ?? model.model ?? '';
  const family = model.details?.family ?? '';
  const capabilities = modelCapabilities(id, { modality: /vision|llava|bakllava|moondream/i.test(`${id} ${family}`) ? 'text+image->text' : '' });
  return { id, label: id, vision: capabilities.vision, context: null, capabilities };
}

/**
 * Ollama takes images as a sibling `images` array of base64 (no data URL
 * prefix) rather than OpenAI-style `image_url` content parts. Normalize any
 * OpenAI-shaped multimodal message so the same history works across providers.
 */
export function toOllamaMessages(messages = []) {
  return messages.map((message) => {
    if (!Array.isArray(message.content)) return message;
    const texts = [];
    const images = [];
    for (const part of message.content) {
      if (part?.type === 'text') texts.push(part.text ?? '');
      else if (part?.type === 'image_url') {
        const url = part.image_url?.url ?? '';
        const comma = url.indexOf(',');
        if (url.startsWith('data:') && comma !== -1) images.push(url.slice(comma + 1));
        else if (url) images.push(url);
      }
    }
    const out = { ...message, content: texts.join('\n') };
    if (images.length) out.images = images;
    return out;
  });
}

/**
 * Ollama adapter (local models). Uses the native `/api/chat` and `/api/tags`
 * endpoints, which stream NDJSON rather than SSE. No API key required.
 */
export const ollamaProvider = {
  id: 'ollama',
  label: 'Ollama (local)',
  defaultBaseUrl: OLLAMA_BASE_URL,
  requiresKey: false,
  reasoning: 'think',

  async listModels({ baseUrl }) {
    const res = await providerFetch(joinUrl(baseUrl, '/api/tags'));
    if (!res.ok) throw new Error(`No se pudo conectar con Ollama (HTTP ${res.status})`);
    const data = await res.json();
    return sortModels((data.models ?? []).map(toOllamaModel).filter((m) => m.id));
  },

  async streamChat({ baseUrl }, { model, messages, tools, signal, onEvent, maxOutputTokens, reasoningEffort }) {
    const body = { model, messages: toOllamaMessages(messages), stream: true };
    if (tools?.length) body.tools = tools;
    if (maxOutputTokens > 0) body.options = { ...(body.options ?? {}), num_predict: maxOutputTokens };
    applyReasoningEffort(body, reasoningEffort, this);

    const res = await providerFetch(joinUrl(baseUrl, '/api/chat'), {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      throw await providerError(res, {
        providerLabel: 'Ollama',
        model,
        hasTools: Boolean(tools?.length),
      });
    }

    return readNDJSON(res, { onEvent, signal });
  },
};
