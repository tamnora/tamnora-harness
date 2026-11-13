// Plugins: agregan herramientas propias al agente (`.tamnora/plugins/*.mjs` o
// las rutas de `config.plugins`). Corren codigo del usuario, asi que pasan por
// permisos (default `ask`).
//
// El registro es **por proyecto** (los patrones son relativos al cwd) y
// **recargable**: un plugin nuevo (o editado) entra en el turno siguiente sin
// reiniciar el server.

import { loadPlugins } from './core.js';
import { EXTENSION_SETTINGS, projectPatterns } from './extensions.js';

function normalizeName(value) {
  return String(value ?? '')
    .replace(/[^a-z0-9_-]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

/** Un conjunto de plugins ya cargado (inmutable): lo que consume el toolset. */
function buildSet(ctx, plugins) {
  const tools = [];
  const used = new Set();
  for (const plugin of plugins) {
    for (const tool of plugin.tools) {
      const name = `plugin__${normalizeName(plugin.id)}__${normalizeName(tool.name)}`;
      if (!name || used.has(name)) continue;
      used.add(name);
      tools.push({
        name,
        source: tool.name,
        plugin: plugin.id,
        description: String(tool.description || tool.name),
        parameters: tool.parameters && typeof tool.parameters === 'object' ? tool.parameters : {},
        required: Array.isArray(tool.required) ? tool.required : [],
        handler: tool.handler,
      });
    }
  }

  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const definitions = tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: { type: 'object', properties: tool.parameters, required: tool.required },
    },
  }));

  async function execute(name, args = {}, { approve } = {}) {
    const tool = byName.get(name);
    if (!tool) return `Herramienta desconocida: ${name}`;
    const decision = (ctx.effectivePermissions?.() ?? ctx.config.permissions ?? {})[tool.name] ?? 'ask';
    if (decision === 'deny') return `Permiso denegado para "${name}".`;
    if (decision === 'ask') {
      const ok = approve ? await approve(name, args) : false;
      if (!ok) return `Permiso denegado para "${name}".`;
    }
    try {
      const out = await tool.handler(args, ctx);
      return typeof out === 'string' ? out : JSON.stringify(out ?? null, null, 2);
    } catch (error) {
      return `Error en ${name}: ${error?.message ?? error}`;
    }
  }

  return {
    definitions,
    handles: (name) => byName.has(name),
    execute,
    count: tools.length,
    list: () => tools.map(({ name, source, plugin, description }) => ({ name, source, plugin, description })),
  };
}

/**
 * Registro de plugins del server.
 *
 * @param {object} ctx
 * @param {string[]} [basePatterns] - `config.plugins[]` (patrones globales)
 */
export function createPluginRegistry(ctx, basePatterns = []) {
  const cache = new Map(); // cwd -> Promise<set>

  const patternsFor = (cwd) => [
    ...basePatterns,
    ...projectPatterns(ctx.store, EXTENSION_SETTINGS.plugins, cwd),
  ];

  async function load(cwd) {
    let plugins = [];
    try {
      plugins = await loadPlugins(cwd, patternsFor(cwd));
    } catch {
      plugins = [];
    }
    return buildSet(ctx, plugins);
  }

  async function get(cwd) {
    const key = String(cwd || ctx.cwd);
    if (!cache.has(key)) cache.set(key, load(key));
    return cache.get(key);
  }

  async function reload(cwd) {
    cache.delete(String(cwd || ctx.cwd));
    return get(cwd);
  }

  return {
    get,
    reload,
    patternsFor,
    enabled: (cwd) => patternsFor(cwd).length > 0,
  };
}
