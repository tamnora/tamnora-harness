// Plugins locales: modulos `.mjs` que exportan `{ name?, tools: [...] }` para
// agregar herramientas propias al agente. Se cargan con `import()` dinamico,
// **opt-in explicito**: solo los patrones declarados en `config.plugins[]`; la
// presencia de archivos en el cwd no ejecuta nada. Cada tool:
// `{ name, description, parameters?, required?, handler(args, ctx) }`.

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { globFiles } from '../tools/glob.js';

export const DEFAULT_PLUGIN_PATTERNS = ['.tamnora/plugins/*.mjs'];

/** Normaliza el modulo de un plugin a `{ id, tools }` (o null). */
export function normalizePlugin(mod, id = '') {
  const value = mod?.default ?? mod;
  if (!value || typeof value !== 'object') return null;
  const tools = Array.isArray(value.tools) ? value.tools : [];
  const valid = tools.filter((tool) => tool && typeof tool.name === 'string' && typeof tool.handler === 'function');
  if (!valid.length) return null;
  return { id: value.name || id, tools: valid };
}

/** Carga los plugins de los `patterns` explicitos (relativos a `cwd`). */
export async function loadPlugins(cwd, patterns = []) {
  const list = [...new Set(patterns ?? [])];
  if (!list.length) return [];
  const plugins = [];
  for (const rel of await globFiles(cwd, list)) {
    try {
      const mod = await import(pathToFileURL(path.join(cwd, rel)).href);
      const plugin = normalizePlugin(mod, rel);
      if (plugin) plugins.push({ ...plugin, path: rel });
    } catch {
      /* plugin roto: se ignora */
    }
  }
  return plugins;
}
