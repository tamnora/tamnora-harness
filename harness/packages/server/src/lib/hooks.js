// Runner de hooks: carga los modulos (`core/src/hooks`) y despacha eventos a
// sus handlers de forma aislada (un hook que tira no rompe el run) y con los
// datos redactados. Es opt-in: sin archivos de hooks, no se ejecuta codigo.
//
// Igual que los plugins, el registro es **por proyecto** y **recargable**.

import { loadHooks, redactDeep } from './core.js';
import { EXTENSION_SETTINGS, projectPatterns } from './extensions.js';

/**
 * Crea el registro. `get(cwd)` devuelve el runner de esa carpeta y `reload(cwd)`
 * lo vuelve a cargar (un hook editado entra sin reiniciar el server).
 */
export function createHookRegistry(ctx, basePatterns = []) {
  const cache = new Map(); // cwd -> Promise<runner>

  const patternsFor = (cwd) => [...basePatterns, ...projectPatterns(ctx.store, EXTENSION_SETTINGS.hooks, cwd)];

  async function build(cwd) {
    let hooks = [];
    try {
      hooks = await loadHooks(cwd, patternsFor(cwd));
    } catch {
      hooks = [];
    }
    const handlers = new Map();
    for (const hook of hooks) {
      for (const [event, fn] of Object.entries(hook.events)) {
        if (typeof fn !== 'function') continue;
        const list = handlers.get(event) ?? [];
        list.push(fn);
        handlers.set(event, list);
      }
    }

    function dispatch(event) {
      const list = [...(handlers.get(event.type) ?? []), ...(handlers.get('*') ?? [])];
      if (!list.length) return;
      const safe = redactDeep(event);
      for (const fn of list) {
        Promise.resolve()
          .then(() => fn(safe, ctx))
          .catch(() => {
            // un hook caido no debe frenar el run
          });
      }
    }

    const view = () =>
      hooks.map((hook) => ({
        id: hook.id,
        path: hook.path,
        events: Object.keys(hook.events).filter((e) => e !== '*'),
      }));

    return { dispatch, count: hooks.length, list: view };
  }

  async function get(cwd) {
    const key = String(cwd || ctx.cwd);
    if (!cache.has(key)) cache.set(key, build(key));
    return cache.get(key);
  }

  async function reload(cwd) {
    cache.delete(String(cwd || ctx.cwd));
    return get(cwd);
  }

  return { get, reload, patternsFor, enabled: (cwd) => patternsFor(cwd).length > 0 };
}
