import { listProviderModels, selectVisibleModels } from '../lib/core.js';
import { sendJson } from '../lib/http.js';
import { createModelCache } from '../lib/modelCache.js';

export function registerModels(route, ctx) {
  const modelCache = createModelCache();

  route('GET', '/api/models', async ({ res, query }) => {
    const providerId = query.get('provider') || ctx.effectiveProviderId();
    const settings = { ...ctx.providerSettings(providerId), apiKey: ctx.apiKeyFor(providerId) };
    if (query.get('baseUrl')) settings.baseUrl = query.get('baseUrl');
    const manual = settings.providerModels?.[providerId] ?? [];
    const key = [providerId, settings.baseUrl ?? '', manual.join(',')].join('|');

    try {
      const { models, cached, stale } = await modelCache.get(key, () => listProviderModels(settings));
      // `models` es el catalogo completo (para buscar); `visible` es la seleccion
      // del usuario para el selector. Sin seleccion, `visible` = todo.
      const visibleModels = ctx.store.getProvider(providerId)?.visibleModels ?? [];
      sendJson(res, 200, {
        provider: providerId,
        models,
        visible: selectVisibleModels(models, visibleModels),
        visibleModels,
        cached: Boolean(cached),
        ...(stale ? { stale } : {}),
      });
    } catch (error) {
      sendJson(res, 200, { provider: providerId, models: [], visible: [], error: error?.message ?? String(error) });
    }
  });
}
