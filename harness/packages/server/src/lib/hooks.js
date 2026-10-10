// Runner de hooks: carga los modulos (`core/src/hooks`) y despacha eventos a
// sus handlers de forma aislada (un hook que tira no rompe el run) y con los
// datos redactados. Es opt-in: sin archivos de hooks, no se ejecuta codigo.

import { loadHooks, redactDeep } from './core.js';

/**
 * Crea el runner. `dispatch(event)` llama a los handlers suscritos a
 * `event.type` (y a los wildcard `*`); no devuelve valor (observadores).
 */
export async function createHookRunner(ctx, patterns = []) {
  let hooks = [];
  try {
    hooks = await loadHooks(ctx.cwd, patterns);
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
    hooks.map((hook) => ({ id: hook.id, path: hook.path, events: Object.keys(hook.events).filter((e) => e !== '*') }));

  return { dispatch, count: hooks.length, list: view };
}
