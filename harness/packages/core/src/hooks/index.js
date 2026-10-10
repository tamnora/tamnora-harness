// Hooks locales: modulos `.mjs` que observan el ciclo de vida del agente
// (cargados con `import()` dinamico, opt-in por presencia y aislados de errores).
// Un hook exporta por default un objeto `{ name?, events: { '<tipo>': fn } }` o
// una funcion (se llama para todos los eventos).

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { globFiles } from '../tools/glob.js';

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
 * Carga los hooks de `patterns` + `.tamnora/hooks/*.mjs` (relativos a `cwd`).
 * Un modulo roto se ignora.
 */
export async function loadHooks(cwd, patterns = []) {
  const list = [...new Set([...(patterns ?? []), ...DEFAULT_HOOK_PATTERNS])];
  const hooks = [];
  for (const rel of await globFiles(cwd, list)) {
    try {
      const mod = await import(pathToFileURL(path.join(cwd, rel)).href);
      const hook = normalizeHookModule(mod, rel);
      if (hook) hooks.push({ ...hook, path: rel });
    } catch {
      /* modulo roto: se ignora */
    }
  }
  return hooks;
}
