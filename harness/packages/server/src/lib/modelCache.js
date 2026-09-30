/**
 * Last-good model catalog cache (openbridge pattern): a provider listing that
 * fails or comes back empty must never wipe the last known catalog. Fresh
 * entries are served from memory for `ttlMs`; after that a refresh is attempted
 * and only replaced when it succeeds with data.
 */
export function createModelCache({ ttlMs = 30 * 60 * 1000, now = Date.now } = {}) {
  const cache = new Map();

  return {
    async get(key, fetcher) {
      const hit = cache.get(key);
      if (hit && now() - hit.at < ttlMs) return { models: hit.models, cached: true };
      try {
        const models = await fetcher();
        if (Array.isArray(models) && models.length) {
          cache.set(key, { at: now(), models });
          return { models, cached: false };
        }
        if (hit) return { models: hit.models, cached: true, stale: 'respuesta vacía' };
        return { models: [], cached: false };
      } catch (error) {
        const message = error?.message ?? String(error);
        if (hit) return { models: hit.models, cached: true, stale: message };
        throw error;
      }
    },
    clear() {
      cache.clear();
    },
  };
}
