import { listProviderModels } from '../lib/core.js';
import { sendJson } from '../lib/http.js';

export function registerModels(route, ctx) {
  route('GET', '/api/models', async ({ res, query }) => {
    const providerId = query.get('provider') || ctx.effectiveProviderId();
    const settings = { ...ctx.providerSettings(providerId), apiKey: ctx.apiKeyFor(providerId) };
    if (query.get('baseUrl')) settings.baseUrl = query.get('baseUrl');

    try {
      const models = await listProviderModels(settings);
      sendJson(res, 200, { provider: providerId, models });
    } catch (error) {
      sendJson(res, 200, { provider: providerId, models: [], error: error?.message ?? String(error) });
    }
  });
}
