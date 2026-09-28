import { openrouterProvider } from './openrouter.js';
import { openaiCompatibleProvider } from './openaiCompatible.js';
import { ollamaProvider } from './ollama.js';
import { OPENAI_COMPATIBLE_PRESETS } from './presets.js';

export const PROVIDERS = [
  openrouterProvider,
  ...OPENAI_COMPATIBLE_PRESETS,
  openaiCompatibleProvider,
  ollamaProvider,
];

/** Lightweight metadata for the settings UI. */
export const PROVIDER_META = PROVIDERS.map(({ id, label, defaultBaseUrl, requiresKey }) => ({
  id,
  label,
  defaultBaseUrl,
  requiresKey,
}));

/**
 * Build an adapter from a user-defined custom provider
 * ({ id, label, baseUrl, models: string[] }).
 */
export function createCustomProvider(def) {
  return {
    ...openaiCompatibleProvider,
    id: def.id,
    label: def.label || def.baseUrl,
    defaultBaseUrl: def.baseUrl,
    requiresKey: true,
    custom: true,
    manualModels: def.models ?? [],
  };
}

export function getProvider(id, customProviders = []) {
  const builtIn = PROVIDERS.find((p) => p.id === id);
  if (builtIn) return builtIn;
  const def = customProviders.find((c) => c.id === id);
  if (def) return createCustomProvider(def);
  return openrouterProvider;
}

/**
 * Resolve a provider adapter plus its runtime config from user settings,
 * falling back to environment defaults (e.g. the bundled OpenRouter key).
 */
export function resolveProviderRuntime({
  providerId = 'openrouter',
  apiKey = '',
  baseUrl = '',
  providerApiKey,
  providerBaseUrl,
  customProviders = [],
  siteUrl,
  siteName,
} = {}) {
  const env = import.meta.env ?? {};
  const provider = getProvider(providerId, customProviders);
  // Accept both naming conventions (apiKey/baseUrl and providerApiKey/providerBaseUrl).
  const keyInput = apiKey || providerApiKey || '';
  const baseUrlInput = baseUrl || providerBaseUrl || '';
  const resolvedKey =
    keyInput || (provider.id === 'openrouter' ? env.VITE_OPENROUTER_API_KEY ?? '' : '');

  return {
    provider,
    config: {
      apiKey: resolvedKey,
      baseUrl: baseUrlInput || provider.defaultBaseUrl,
      siteUrl: siteUrl ?? env.VITE_SITE_URL ?? 'https://tamnora.com',
      siteName: siteName ?? env.VITE_SITE_NAME ?? 'Tamnora Chat',
    },
  };
}

function manualModel(model) {
  if (typeof model === 'string') return { id: model, label: model, vision: false };
  const id = model.id ?? model.name ?? '';
  return { id, label: model.label ?? id, vision: Boolean(model.vision) };
}

export async function listProviderModels(settings = {}) {
  const { provider, config } = resolveProviderRuntime(settings);
  // A manual model list (per provider) always wins, so gateways without a
  // usable /models endpoint still work.
  const manual = settings.providerModels?.[provider.id];
  if (manual?.length) return manual.map(manualModel).filter((m) => m.id);
  if (provider.manualModels?.length) {
    return provider.manualModels.map(manualModel).filter((m) => m.id);
  }
  return provider.listModels(config);
}

/**
 * Test a provider's connection by fetching its model list.
 * If the endpoint is unavailable but a manual model list exists, it still
 * reports success (the chat endpoint may work while /models does not).
 */
export async function testProviderConnection(settings = {}) {
  const { provider, config } = resolveProviderRuntime(settings);
  const manual = settings.providerModels?.[provider.id] ?? [];
  try {
    const models = await provider.listModels(config);
    return { ok: true, count: models.length, source: 'api', models };
  } catch (error) {
    const message = error?.message ?? String(error);
    if (manual.length) {
      return { ok: true, count: manual.length, source: 'manual', note: message };
    }
    return { ok: false, error: message };
  }
}

export async function streamChat(settings, params) {
  const { provider, config } = resolveProviderRuntime(settings);
  return provider.streamChat(config, params);
}
