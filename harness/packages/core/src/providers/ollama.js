import { readNDJSON } from './stream.js';
import { joinUrl, providerError, sortModels } from './utils.js';

const OLLAMA_BASE_URL = 'http://localhost:11434';

function toOllamaModel(model) {
  const id = model.name ?? model.model ?? '';
  const family = model.details?.family ?? '';
  const vision = /vision|llava|bakllava|moondream/i.test(`${id} ${family}`);
  return { id, label: id, vision, context: null };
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

  async listModels({ baseUrl }) {
    const res = await fetch(joinUrl(baseUrl, '/api/tags'));
    if (!res.ok) throw new Error(`No se pudo conectar con Ollama (HTTP ${res.status})`);
    const data = await res.json();
    return sortModels((data.models ?? []).map(toOllamaModel).filter((m) => m.id));
  },

  async streamChat({ baseUrl }, { model, messages, tools, signal, onEvent }) {
    const body = { model, messages, stream: true };
    if (tools?.length) body.tools = tools;

    const res = await fetch(joinUrl(baseUrl, '/api/chat'), {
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

    return readNDJSON(res, { onEvent });
  },
};
