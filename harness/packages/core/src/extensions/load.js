// Carga de modulos de extension locales (hooks/plugins): solo los patrones
// explicitos, deduplicados; un modulo roto se ignora.

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { globFiles } from '../tools/glob.js';

export async function loadExtensionModules(cwd, patterns, normalize) {
  const list = [...new Set(patterns ?? [])];
  if (!list.length) return [];
  const items = [];
  for (const rel of await globFiles(cwd, list)) {
    try {
      const mod = await import(pathToFileURL(path.join(cwd, rel)).href);
      const item = normalize(mod, rel);
      if (item) items.push({ ...item, path: rel });
    } catch {
      /* modulo roto: se ignora */
    }
  }
  return items;
}
