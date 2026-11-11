// Shared helpers for provider adapters.

import { modelCapabilities } from './capabilities.js';

/**
 * Raiz del API. Los usuarios pegan a veces la URL completa del endpoint como
 * baseUrl (`https://.../v1/chat/completions`); se recorta el sufijo de endpoint
 * conocido para no armar rutas duplicadas (`.../chat/completions/images/generations`).
 */
export function apiRoot(baseUrl) {
  return String(baseUrl ?? '')
    .replace(/\/+$/, '')
    .replace(/\/(?:chat\/completions|images\/generations|audio\/(?:speech|transcriptions|translations))$/i, '');
}

export function joinUrl(baseUrl, path) {
  return `${apiRoot(baseUrl)}${path}`;
}

export function authHeaders({ apiKey, headers = {} }) {
  const result = { ...headers };
  if (apiKey) result.Authorization = `Bearer ${apiKey}`;
  return result;
}

const NETWORK_CODES = [
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'ENOTFOUND',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
];

/**
 * Wrap `fetch` so a low-level network failure (DNS, connection refused, TLS,
 * offline) produces a readable message instead of the bare "fetch failed".
 * The original error is kept as `cause` and its code is promoted so retry
 * heuristics still recognize the failure as transient.
 */
export async function providerFetch(url, init) {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    const cause = error?.cause;
    const code = cause?.code ?? error?.code;
    const message = String(error?.message ?? '');
    const networkish =
      NETWORK_CODES.includes(code) || /fetch failed|network|socket|econnrefused|enotfound|econnreset/i.test(message);
    if (!networkish) throw error;

    let host = url;
    try {
      host = new URL(url).host;
    } catch {
      /* keep the raw url */
    }
    const detail = cause?.message && cause.message !== message ? ` (${cause.message})` : '';
    const friendly = new Error(`No se pudo conectar con ${host}${detail}. Revisá la red, el DNS o el proxy.`);
    friendly.cause = error;
    if (code) friendly.code = code;
    throw friendly;
  }
}

/**
 * Build a descriptive error from a failed provider response, detecting the
 * common "model does not support tools" case.
 */
export async function providerError(response, { providerLabel, model, hasTools }) {
  let detail = '';
  try {
    const body = await response.json();
    detail = body?.error?.message ?? body?.error?.data?.message ?? body?.message ?? '';
    if (!detail && typeof body?.error === 'string') detail = body.error;
    if (!detail && body?.error && typeof body.error === 'object') {
      try {
        detail = JSON.stringify(body.error.data ?? body.error);
      } catch {
        detail = '';
      }
    }
  } catch {
    try {
      detail = await response.text();
    } catch {
      detail = '';
    }
  }
  // Cap the tail (openbridge-style): long provider dumps hide the real cause.
  if (detail) detail = String(detail).trim().slice(-400);

  if ((response.status === 400 || response.status === 422) && hasTools) {
    return new Error(
      `El modelo "${model}" no soporta herramientas (tools) en ${providerLabel}. ` +
        'Desactívalas o elegí un modelo compatible con function calling.'
    );
  }

  const suffix = detail ? `: ${detail}` : ': ' + response.statusText;
  return new Error(`${providerLabel} error ${response.status}${suffix}`);
}

/** USD por 1M de tokens, que es como se comparan los modelos. */
const perMillion = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 1e6 * 1e4) / 1e4 : null;
};

export function normalizeModel(model) {
  const id = model.id ?? model.name ?? model.model ?? '';
  const label = model.name ?? model.label ?? model.model ?? id;
  const capabilities = modelCapabilities(id, model);
  const context =
    Number(
      model.context_length ??
        model.context_length_tokens ??
        model.max_context_length ??
        model.context_window ??
        model.context ??
        0
    ) || null;
  const prompt = perMillion(model.pricing?.prompt);
  const completion = perMillion(model.pricing?.completion);
  const free = id.endsWith(':free') || (prompt === 0 && completion === 0);
  return { id, label, vision: capabilities.vision, context, free, pricing: { prompt, completion }, capabilities };
}

export function sortModels(models) {
  return [...models].sort((a, b) => a.label.localeCompare(b.label));
}
