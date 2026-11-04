// Hooks locales: modulos `.mjs` que observan el ciclo de vida del agente
// (cargados con `import()` dinamico). Es **opt-in explicito**: solo se cargan
// los patrones declarados en `config.hooks[]`; la mera presencia de archivos en
// el cwd no ejecuta nada. Un hook exporta por default un objeto
// `{ name?, events: { '<tipo>': fn } }` o una funcion (se llama para todos los
// eventos).

import { loadExtensionModules } from '../extensions/load.js';

export const DEFAULT_HOOK_PATTERNS = ['.tamnora/hooks/*.mjs'];

/** Normaliza el modulo de un hook a `{ id, events }` (o null si no es valido). */
export function normalizeHookModule(mod, id = '') {
  const value = mod?.default ?? mod;
  if (typeof value === 'function') return { id, events: { '*': value } };
  if (value && typeof value === 'object' && value.events && typeof value.events === 'object') {
    return { id: value.name || id, events: value.events };
  }
  if (value && typeof value === 'object' && typeof value.onEvent === 'function') {
    return { id: value.name || id, events: { '*': value.onEvent } };
  }
  return null;
}

/**
 * Carga los hooks de los `patterns` explicitos (relativos a `cwd`). Sin
 * patrones no se importa nada: abrir un proyecto no ejecuta codigo por si solo.
 * Un modulo roto se ignora.
 */
export async function loadHooks(cwd, patterns = []) {
  return loadExtensionModules(cwd, patterns, normalizeHookModule);
}
