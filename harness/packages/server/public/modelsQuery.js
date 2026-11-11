// Busqueda de modelos: logica pura, sin DOM, para poder testearla en Node.
// Vive separada del picker (`models.js`) porque ese importa `chrome.js`, que
// toca el DOM al cargarse; este modulo no importa nada.

// Mismo vocabulario que `core/src/providers/capabilities.js` (el cliente no
// puede importar del core: esto se sirve como modulo estatico del navegador).
export const CAP_TAGS = {
  vision: 'visión',
  image: 'imagen',
  video: 'video',
  tts: 'voz',
  stt: 'escucha',
  tools: 'tools',
  reasoning: 'razona',
};

/** Etiquetas activas de un modelo, para badges y para buscar. */
export function capabilityTags(caps) {
  const source = caps && typeof caps === 'object' ? caps : {};
  return Object.entries(CAP_TAGS)
    .filter(([key]) => source[key])
    .map(([, label]) => label);
}

/** Sin acentos ni mayúsculas, para que "vision" encuentre "visión". */
function fold(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

/**
 * ¿El modelo coincide con la consulta? La consulta se parte en términos y
 * todos deben aparecer (AND) en el id, el label o sus capacidades, sin
 * distinguir mayúsculas ni acentos. Vacío coincide con todo.
 */
export function matchModel(query, model) {
  const q = fold(query).trim();
  if (!q) return true;
  const hay = fold(`${model?.id ?? ''} ${model?.label ?? ''} ${capabilityTags(model?.capabilities).join(' ')}`);
  return q.split(/\s+/).every((term) => hay.includes(term));
}

/** Filtra un catálogo por consulta. `models` ausente o no-array → []. */
export function filterModels(query, models) {
  return Array.isArray(models) ? models.filter((m) => matchModel(query, m)) : [];
}

/**
 * Vista del picker: `'all'` (todo el catálogo), `'free'` (solo gratis) o
 * `'selected'` (solo lo tildado). `checked` es un Set o lista de ids.
 */
export function applyView(view, models, checked = []) {
  const list = Array.isArray(models) ? models : [];
  const ids = checked instanceof Set ? checked : new Set(checked ?? []);
  if (view === 'free') return list.filter((m) => Boolean(m?.free));
  if (view === 'selected') return list.filter((m) => ids.has(m?.id));
  return list;
}

/**
 * Aplica la seleccion guardada a un catalogo. Sin seleccion devuelve todo.
 * Espeja `selectVisibleModels` del core para poder recalcular en el cliente sin
 * volver a pedir el catalogo (591 KB) cada vez que cambia de pestaña.
 */
export function pickVisible(catalog, selected) {
  if (!Array.isArray(catalog) || !catalog.length) return [];
  if (!Array.isArray(selected) || !selected.length) return catalog;
  const wanted = new Set(selected.map(String));
  return catalog.filter((m) => wanted.has(String(m?.id)));
}
