// Opt-in por proyecto para plugins y hooks.
//
// Los patrones declarados en `tamnora.json` (`plugins[]` / `hooks[]`) siguen
// siendo la via principal. Estos son el complemento: patrones guardados en la
// base y asociados a una carpeta, para que el agente (o el usuario) pueda
// habilitar extensiones de un proyecto sin editar el archivo de configuracion.
//
// Sigue siendo **opt-in explicito**: abrir un repo de terceros no ejecuta
// nada, porque sin patron declarado no se importa ningun modulo.

const PLUGIN_SETTING = 'projectPluginPatterns';
const HOOK_SETTING = 'projectHookPatterns';

export const EXTENSION_SETTINGS = {
  plugins: PLUGIN_SETTING,
  hooks: HOOK_SETTING,
};

/** Patrones guardados para una carpeta (lista vacia si no hay). */
export function projectPatterns(store, setting, cwd) {
  if (!cwd) return [];
  const map = store.getSetting(setting) ?? {};
  if (!map || typeof map !== 'object') return [];
  const list = map[String(cwd)];
  return Array.isArray(list) ? list.map(String).filter(Boolean) : [];
}

/** Todos los patrones guardados (para la vista de la consola). */
export function allProjectPatterns(store, setting) {
  const map = store.getSetting(setting) ?? {};
  if (!map || typeof map !== 'object') return {};
  const out = {};
  for (const [cwd, list] of Object.entries(map)) {
    if (Array.isArray(list) && list.length) out[cwd] = list.map(String).filter(Boolean);
  }
  return out;
}

/** Agrega un patron para una carpeta (idempotente). */
export function addProjectPattern(store, setting, cwd, pattern) {
  const value = String(pattern ?? '').trim();
  if (!cwd || !value) return false;
  const map = { ...(store.getSetting(setting) ?? {}) };
  const list = Array.isArray(map[String(cwd)]) ? map[String(cwd)].map(String) : [];
  if (!list.includes(value)) list.push(value);
  map[String(cwd)] = list;
  store.setSetting(setting, map);
  return true;
}

/** Saca un patron de una carpeta. */
export function removeProjectPattern(store, setting, cwd, pattern) {
  const map = { ...(store.getSetting(setting) ?? {}) };
  const list = Array.isArray(map[String(cwd)]) ? map[String(cwd)].map(String) : [];
  const next = list.filter((item) => item !== String(pattern));
  if (next.length) map[String(cwd)] = next;
  else delete map[String(cwd)];
  store.setSetting(setting, map);
  return true;
}
