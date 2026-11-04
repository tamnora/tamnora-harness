import { requestStream } from './openaiCompatible.js';
import { applyPromptCache } from './cache.js';
import { applyReasoningEffort } from './reasoning.js';
import { joinUrl, providerFetch, normalizeModel, sortModels } from './utils.js';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

function openrouterHeaders({ apiKey, siteUrl, siteName, headers = {} }) {
  return {
    Authorization: `Bearer ${apiKey}`,
    'HTTP-Referer': siteUrl ?? 'https://tamnora.com',
    'X-Title': siteName ?? 'Tamnora Chat',
    ...headers,
  };
}

/**
 * OpenRouter adapter. Expone el catalogo completo (pagos y gratis), sin los
 * alias `~familia-latest` ni las variantes `:batch` (mismo modelo, cola
 * diferida), que son ruido de seleccion. Los gratis salen primero para que el
 * modelo por defecto siga siendo uno sin costo.
 */
export const openrouterProvider = {
  id: 'openrouter',
  label: 'OpenRouter',
  defaultBaseUrl: OPENROUTER_BASE_URL,
  requiresKey: true,
  // OpenRouter pasa cache_control a Anthropic; en otros modelos queda sin efecto.
  caching: 'anthropic',
  // OpenRouter acepta el enum completo (max/xhigh/high/medium/low/minimal/none).
  reasoning: 'effort',

  async listModels({ apiKey, siteUrl, siteName }) {
    const res = await providerFetch(joinUrl(OPENROUTER_BASE_URL, '/models'), {
      headers: openrouterHeaders({ apiKey, siteUrl, siteName }),
    });
    if (!res.ok) throw new Error(`No se pudo listar modelos (HTTP ${res.status})`);
    const { data } = await res.json();
    return sortModels(
      (data ?? [])
        .filter((m) => !m.id?.startsWith('~') && !m.id?.endsWith(':batch'))
        .map(normalizeModel)
        .filter((m) => m.id)
    ).sort((a, b) => Number(b.free) - Number(a.free));
  },

  async streamChat(ctx, { model, messages, tools, signal, onEvent, maxOutputTokens, promptCaching, reasoningEffort }) {
    const body = { model, messages, stream: true };
    if (tools?.length) body.tools = tools;
    if (maxOutputTokens > 0) body.max_tokens = maxOutputTokens;
    if (promptCaching) applyPromptCache(body, { mode: this?.caching ?? 'none' });
    applyReasoningEffort(body, reasoningEffort, this);

    return requestStream({
      url: joinUrl(OPENROUTER_BASE_URL, '/chat/completions'),
      headers: openrouterHeaders(ctx),
      providerLabel: 'OpenRouter',
      model,
      body,
      signal,
      onEvent,
    });
  },
};
