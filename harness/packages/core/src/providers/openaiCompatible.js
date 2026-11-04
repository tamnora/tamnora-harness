import { readOpenAISSE } from './stream.js';
import { applyPromptCache } from './cache.js';
import { applyReasoningEffort } from './reasoning.js';
import { joinUrl, authHeaders, providerError, providerFetch, normalizeModel, sortModels } from './utils.js';

/**
 * Generic adapter for any OpenAI-compatible chat completions API
 * (OpenAI, Groq, DeepSeek, Together, llama.cpp, vLLM, LM Studio, ...).
 */
export const openaiCompatibleProvider = {
  id: 'openai-compatible',
  label: 'OpenAI-compatible',
  defaultBaseUrl: 'https://api.openai.com/v1',
  requiresKey: true,
  // El adaptador generico no sabe si el servidor entiende `reasoning_effort`;
  // los presets que si lo soportan lo declaran (`reasoning: 'effort'`).
  reasoning: 'none',

  async listModels({ baseUrl, apiKey, headers }) {
    const res = await providerFetch(joinUrl(baseUrl, '/models'), {
      headers: authHeaders({ apiKey, headers }),
    });
    if (!res.ok) throw new Error(`No se pudo listar modelos (HTTP ${res.status})`);
    const data = await res.json();
    const list = data.data ?? data.models ?? [];
    return sortModels(list.map(normalizeModel).filter((m) => m.id));
  },

  async streamChat({ baseUrl, apiKey, headers }, { model, messages, tools, signal, onEvent, maxOutputTokens, promptCaching, reasoningEffort }) {
    const buildBody = () => {
      const body = { model, messages, stream: true };
      if (tools?.length) body.tools = tools;
      if (maxOutputTokens > 0) {
        // OpenAI o-series exige `max_completion_tokens`; el resto usa `max_tokens`.
        const field = this?.maxTokensField ?? 'max_tokens';
        body[field] = maxOutputTokens;
      }
      if (promptCaching) applyPromptCache(body, { mode: this?.caching ?? 'none' });
      applyReasoningEffort(body, reasoningEffort, this);
      return body;
    };
    const run = (body) =>
      requestStream({
        url: joinUrl(baseUrl, '/chat/completions'),
        headers: authHeaders({ apiKey, headers }),
        providerLabel: 'OpenAI-compatible',
        model,
        body,
        signal,
        onEvent,
      });

    // La mayoria de los proveedores (OpenAI, MiniMax, DeepSeek, Groq...) solo
    // reportan `usage` en streaming si se pide explicitamente.
    try {
      return await run({ ...buildBody(), stream_options: { include_usage: true } });
    } catch (error) {
      // Servidores OpenAI-compatibles que no conocen `stream_options`.
      if (!/stream_options/i.test(error?.message ?? '')) throw error;
      return run(buildBody());
    }
  },
};

export async function requestStream({ url, headers, providerLabel, model, body, signal, onEvent }) {
  const res = await providerFetch(url, {
    method: 'POST',
    signal,
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw await providerError(res, {
      providerLabel,
      model,
      hasTools: Boolean(body.tools?.length),
    });
  }

  return readOpenAISSE(res, { onEvent, signal });
}
