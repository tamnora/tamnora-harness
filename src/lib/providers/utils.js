// Shared helpers for provider adapters.

export function joinUrl(baseUrl, path) {
  return `${String(baseUrl).replace(/\/+$/, '')}${path}`;
}

export function authHeaders({ apiKey, headers = {} }) {
  const result = { ...headers };
  if (apiKey) result.Authorization = `Bearer ${apiKey}`;
  return result;
}

/**
 * Build a descriptive error from a failed provider response, detecting the
 * common "model does not support tools" case.
 */
export async function providerError(response, { providerLabel, model, hasTools }) {
  let detail = '';
  try {
    const body = await response.json();
    detail = body?.error?.message ?? body?.message ?? '';
  } catch {
    try {
      detail = await response.text();
    } catch {
      detail = '';
    }
  }

  if ((response.status === 400 || response.status === 422) && hasTools) {
    return new Error(
      `El modelo "${model}" no soporta herramientas (tools) en ${providerLabel}. ` +
        'Desactívalas en ⚙ Configuración → Herramientas, o elegí un modelo compatible con function calling.'
    );
  }

  const suffix = detail ? `: ${detail}` : ': ' + response.statusText;
  return new Error(`${providerLabel} error ${response.status}${suffix}`);
}

export function normalizeModel(model) {
  const id = model.id ?? model.name ?? model.model ?? '';
  const label = model.name ?? model.label ?? model.model ?? id;
  const modality = model.architecture?.modality ?? model.modality ?? '';
  const vision =
    (typeof modality === 'string' && modality.includes('image')) ||
    Array.isArray(model.input_modalities) && model.input_modalities.includes('image');
  return { id, label, vision };
}

export function sortModels(models) {
  return [...models].sort((a, b) => a.label.localeCompare(b.label));
}
