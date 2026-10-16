import { readApp, writeApp } from './app.js';

/**
 * Export/import portable de la configuracion de la casa (app.json + tablas
 * `providers` y `settings` de la base global). Los secretos (API keys, hash de
 * usuario, token de Telegram, `authSecret`) se enmascaran salvo `withSecrets`;
 * al importar, los valores enmascarados se saltan y se conserva lo existente.
 */

export const CONFIG_KIND = 'tamnora-config';
export const CONFIG_VERSION = 1;
export const MASKED = '<<tamnora:secreto>>';

const LINKAGE_PREFIXES = ['telegram:', 'scheduleSession:'];

function isSecretValue(value) {
  return typeof value === 'string' && value !== '' && !value.startsWith('env:');
}

function isLinkageKey(key) {
  return LINKAGE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function maskApp(app) {
  const out = structuredClone(app);
  if (isSecretValue(out.authSecret)) out.authSecret = MASKED;
  if (out.user) out.user = MASKED;
  if (out.telegram && isSecretValue(out.telegram.token)) out.telegram.token = MASKED;
  if (out.tunnel && isSecretValue(out.tunnel.token)) out.tunnel.token = MASKED;
  return out;
}

function providerToPortable(provider, withSecrets) {
  const apiKey = withSecrets || !isSecretValue(provider.apiKey) ? provider.apiKey ?? '' : MASKED;
  return {
    id: provider.id,
    label: provider.label,
    baseUrl: provider.baseUrl ?? '',
    apiKey,
    models: provider.models ?? [],
    requiresKey: provider.requiresKey,
    custom: Boolean(provider.custom),
    enabled: provider.enabled !== false,
  };
}

function exportableSettings(all) {
  const out = {};
  for (const [key, value] of Object.entries(all)) {
    if (isLinkageKey(key)) continue;
    out[key] = value;
  }
  return out;
}

function normalizePayload(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('El archivo no es un objeto JSON valido.');
  }
  if (data.kind !== CONFIG_KIND) {
    throw new Error(`No parece un export de Tamnora (kind: ${data.kind ?? 'desconocido'}).`);
  }
  if (Number(data.version) > CONFIG_VERSION) {
    throw new Error(`Version de export no soportada: ${data.version} (max ${CONFIG_VERSION}).`);
  }
  return data;
}

function mergeMaskAware(target, source) {
  for (const [key, value] of Object.entries(source)) {
    if (value === MASKED) continue;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const base = target[key] && typeof target[key] === 'object' && !Array.isArray(target[key]) ? target[key] : {};
      target[key] = mergeMaskAware({ ...base }, value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

/** Arma el payload portable a partir del store y `app.json`. */
export function exportConfig({ store, withSecrets = false, now } = {}) {
  const app = readApp();
  return {
    kind: CONFIG_KIND,
    version: CONFIG_VERSION,
    exportedAt: new Date(now ?? Date.now()).toISOString(),
    secrets: withSecrets,
    app: withSecrets ? app : maskApp(app),
    providers: store.listProviders().map((provider) => providerToPortable(provider, withSecrets)),
    settings: exportableSettings(store.allSettings()),
  };
}

/**
 * Aplica un payload portable sobre el store y `app.json`. Con `dryRun` no
 * escribe nada. Devuelve un resumen (proveedores, ajustes y claves faltantes).
 */
export function importConfig(store, data, { dryRun = false } = {}) {
  const payload = normalizePayload(data);
  const summary = { app: true, providers: 0, settings: 0, missingKeys: [] };

  const app = readApp();
  mergeMaskAware(app, payload.app ?? {});

  for (const provider of payload.providers ?? []) {
    if (!provider?.id) continue;
    const existing = store.getProvider(provider.id);
    let apiKey = provider.apiKey ?? '';
    if (apiKey === MASKED) {
      apiKey = existing?.apiKey ?? '';
      if (!apiKey) summary.missingKeys.push(provider.id);
    }
    if (!dryRun) {
      store.saveProvider({
        id: provider.id,
        label: provider.label,
        baseUrl: provider.baseUrl,
        apiKey,
        models: provider.models,
        requiresKey: provider.requiresKey,
        custom: provider.custom,
        enabled: provider.enabled !== false,
      });
    }
    summary.providers += 1;
  }

  for (const [key, value] of Object.entries(payload.settings ?? {})) {
    if (isLinkageKey(key)) continue;
    if (!dryRun) store.setSetting(key, value);
    summary.settings += 1;
  }

  if (!dryRun) writeApp(app);
  return summary;
}
