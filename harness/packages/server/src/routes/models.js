import { listProviderModels } from '../lib/core.js';
import { sendJson } from '../lib/http.js';
import { createModelCache } from '../lib/modelCache.js';

export function registerModels(route, ctx) {
  const modelCache = createModelCache();

  route('GET', '/api/models', async ({ res, query }) => {
    const providerId = query.get('provider') || ctx.effectiveProviderId();
    const settings = { ...ctx.providerSettings(providerId), apiKey: ctx.apiKeyFor(providerId) };
    if (query.get('baseUrl')) settings.baseUrl = query.get('baseUrl');
    const key = [providerId, settings.baseUrl ?? '', (settings.models ?? []).join(',')].join('|');

    try {
      const { models, cached, stale } = await modelCache.get(key, () => listProviderModels(settings));
      sendJson(res, 200, {
        provider: providerId,
        models,
        cached: Boolean(cached),
        ...(stale ? { stale } : {}),
      });
    } catch (error) {
      sendJson(res, 200, { provider: providerId, models: [], error: error?.message ?? String(error) });
    }
  });
}
