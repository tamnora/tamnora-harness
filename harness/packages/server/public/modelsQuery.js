// Busqueda de modelos: logica pura, sin DOM, para poder testearla en Node.
// Vive separada del picker (`models.js`) porque ese importa `chrome.js`, que
// toca el DOM al cargarse; este modulo no importa nada.

/**
 * ¿El modelo coincide con la consulta? La consulta se parte en términos y
 * todos deben aparecer (AND) en el id o el label, sin distinguir mayúsculas.
 * Vacío coincide con todo.
 */
export function matchModel(query, model) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return true;
  const hay = `${model?.id ?? ''} ${model?.label ?? ''}`.toLowerCase();
  return q.split(/\s+/).every((term) => hay.includes(term));
}

/** Filtra un catálogo por consulta. `models` ausente o no-array → []. */
export function filterModels(query, models) {
  return Array.isArray(models) ? models.filter((m) => matchModel(query, m)) : [];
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
