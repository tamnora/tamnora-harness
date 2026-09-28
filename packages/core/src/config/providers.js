// Compose the settings object that `resolveProviderRuntime` / `listProviderModels`
// consume, merging a stored provider record over the project config.

/**
 * @param {object} opts
 * @param {string} opts.providerId
 * @param {object} [opts.stored] - provider row from the Store ({ apiKey, baseUrl, models, custom, label })
 * @param {object} [opts.config] - project config (tamnora.json)
 * @param {object[]} [opts.customProviders] - custom provider definitions from config
 */
export function composeProviderSettings({ providerId, stored = {}, config = {}, customProviders = [] } = {}) {
  const models = Array.isArray(stored.models) ? stored.models : [];
  const custom = stored.custom
    ? [{ id: providerId, label: stored.label || providerId, baseUrl: stored.baseUrl || '', models }]
    : customProviders;

  return {
    providerId,
    apiKey: stored.apiKey || config.apiKey || '',
    baseUrl: stored.baseUrl || config.baseUrl || undefined,
    customProviders: custom,
    providerModels: models.length ? { [providerId]: models } : config.providerModels ?? {},
  };
}
