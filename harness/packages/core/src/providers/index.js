import { openrouterProvider } from './openrouter.js';
import { openaiCompatibleProvider } from './openaiCompatible.js';
import { ollamaProvider } from './ollama.js';
import { OPENAI_COMPATIBLE_PRESETS } from './presets.js';
import { modelCapabilities } from './capabilities.js';
import { envValue } from '../env.js';

export const PROVIDERS = [
  openrouterProvider,
  ...OPENAI_COMPATIBLE_PRESETS,
  openaiCompatibleProvider,
  ollamaProvider,
];

/** Lightweight metadata for the settings UI. */
export const PROVIDER_META = PROVIDERS.map(({ id, label, defaultBaseUrl, requiresKey, reasoning }) => ({
  id,
  label,
  defaultBaseUrl,
  requiresKey,
  reasoning: reasoning ?? 'none',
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
    reasoning: def.reasoning ?? 'none',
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
 * Resolve a provider adapter plus its runtime config, falling back to
 * environment defaults (e.g. a bundled OpenRouter key).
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
  const provider = getProvider(providerId, customProviders);
  const keyInput = apiKey || providerApiKey || '';
  const baseUrlInput = baseUrl || providerBaseUrl || '';
  const envKey =
    provider.id === 'openrouter'
      ? envValue(['OPENROUTER_API_KEY', 'VITE_OPENROUTER_API_KEY'], '')
      : '';
  const resolvedKey = keyInput || envKey;

  return {
    provider,
    config: {
      apiKey: resolvedKey,
      baseUrl: baseUrlInput || provider.defaultBaseUrl,
      siteUrl: siteUrl ?? envValue(['SITE_URL', 'VITE_SITE_URL'], 'https://tamnora.com'),
      siteName: siteName ?? envValue(['SITE_NAME', 'VITE_SITE_NAME'], 'Tamnora Chat'),
    },
  };
}

function manualModel(model) {
  if (typeof model === 'string') {
    return { id: model, label: model, vision: false, capabilities: modelCapabilities(model) };
  }
  const id = model.id ?? model.name ?? '';
  const capabilities = modelCapabilities(id, model);
  return { id, label: model.label ?? id, vision: capabilities.vision, capabilities };
}

/**
 * Acota un catalogo a la seleccion del usuario. `visible` vacio o ausente
 * significa "sin seleccion": se muestra todo. Es solo de presentacion, no
 * cambia la resolucion del provider.
 */
export function selectVisibleModels(models = [], visible = null) {
  if (!Array.isArray(models) || !models.length) return [];
  if (!Array.isArray(visible) || !visible.length) return models;
  const wanted = new Set(visible.map(String));
  return models.filter((m) => wanted.has(String(m?.id)));
}

/**
 * Modelos de un proveedor: el catalogo del API **mas** la lista manual del
 * registro ("modelos (coma, opcional)"), sin duplicar ids. La lista manual no
 * reemplaza al catalogo (asi el picker puede mostrar todos los modelos del
 * proveedor y el usuario agregar a su seleccion); solo es el catalogo entero
 * cuando el API no lista modelos (o falla).
 */
export async function listProviderModels(settings = {}) {
  const { provider, config } = resolveProviderRuntime(settings);
  const manual = settings.providerModels?.[provider.id]?.length
    ? settings.providerModels[provider.id]
    : provider.manualModels ?? [];
  const manualList = manual.map(manualModel).filter((m) => m.id);
  try {
    const listed = await provider.listModels(config);
    if (!manualList.length) return listed;
    const seen = new Set(listed.map((m) => m.id));
    return [...listed, ...manualList.filter((m) => !seen.has(m.id))];
  } catch (error) {
    if (manualList.length) return manualList;
    throw error;
  }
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
