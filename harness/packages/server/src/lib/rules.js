// Reglas de proyecto por path inyectadas en runtime. Se engancha al seam de
// ciclo de vida del agente: cuando una tool toca un archivo que matchea el
// `paths:` de una regla, se agrega al contexto de las proximas rondas (efimera,
// no se persiste). Dedup: una instancia por run, cada regla una vez.

import { loadRules, rulesForPath, buildPathRulesBlock } from './core.js';

const PATH_TOOLS = new Set(['read', 'write', 'edit', 'list']);

/**
 * Crea un handler `onLifecycle(event, payload)` para las reglas por path.
 * Devuelve `null` si no hay patrones configurados.
 */
export function createRulesInjector({ cwd, patterns = [] }) {
  if (!patterns.length) return null;
  let cached = null;
  let loading = null;
  const injected = new Set();

  async function all() {
    if (cached) return cached;
    if (!loading) {
      loading = loadRules(cwd, patterns)
        .catch(() => [])
        .then((rules) => {
          cached = rules;
          return rules;
        });
    }
    return loading;
  }

  return async function onLifecycle(event) {
    if (event?.type !== 'tool.after' || !PATH_TOOLS.has(event.name)) return undefined;
    const rel = event.args?.path ?? event.args?.file;
    if (!rel || typeof rel !== 'string') return undefined;
    const rules = await all();
    const matches = rulesForPath(rules, rel).filter((rule) => !injected.has(rule.id));
    if (!matches.length) return undefined;
    for (const rule of matches) injected.add(rule.id);
    return { inject: buildPathRulesBlock(matches, rel) };
  };
}
