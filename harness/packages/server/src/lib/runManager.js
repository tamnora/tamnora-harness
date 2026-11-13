// Gestiona los runs activos del server, desacoplados del request HTTP: si el
// cliente se desconecta (por ejemplo, el celular bloquea la pantalla), el run
// sigue; cada evento se persiste con un cursor para que un cliente nuevo pueda
// reconectar y reconstruir el turno en curso.

/**
 * @param {object} deps
 * @param {import('../../../core/src/storage/sqlite.js').Store} deps.store
 */
export function createRunManager({ store }) {
  const runs = new Map();
  const listeners = new Set();
  // Resolvers esperando a que el run de una sesion termine (`waitForIdle`).
  const idleWaiters = new Map();

  function settleIdle(sessionId) {
    const waiters = idleWaiters.get(sessionId);
    if (!waiters) return;
    idleWaiters.delete(sessionId);
    for (const resolve of waiters) resolve();
  }

  function persist(run, sessionId, type, data, agentId) {
    const coalesce =
      (type === 'text' || type === 'reasoning') &&
      run?.lastEvent &&
      run.lastEvent.type === type &&
      run.lastEvent.agentId === agentId;
    if (coalesce) {
      store.updateSessionEvent(run.lastEvent.id, data);
      return { id: run.lastEvent.id, type, data, agentId };
    }
    const id = store.addSessionEvent(sessionId, { agentId, type, data });
    if (run) run.lastEvent = { id, type, agentId };
    return { id, type, data, agentId };
  }

  function emit(sessionId, type, data, { agentId = null } = {}) {
    const run = runs.get(sessionId) ?? null;
    const event = persist(run, sessionId, type, data, agentId);
    if (run) {
      for (const subscriber of [...run.subscribers]) {
        try {
          subscriber(event);
        } catch {
          // un suscriptor caido no debe frenar el run
        }
      }
    }
    notify(sessionId, type, data, event.id);
    return event;
  }

  /**
   * Ciclo de vida del run hacia los suscriptores globales (`subscribeAll`).
   *
   * A diferencia de `emit`, esto NO se persiste: es una notificacion, no parte
   * del log del run. Persistirla desalinearia el cursor de `?from=` y ademas la
   * borraria `clearSessionEvents` al empezar el siguiente run. El `id: 0` marca
   * "esto no viene del log".
   */
  function announce(sessionId, phase, extra = {}) {
    const type = phase === 'start' ? 'run_start' : 'run_end';
    notify(sessionId, type, { sessionId, ...extra }, 0);
  }

  function notify(sessionId, type, data, id) {
    const event = { id, type, data, agentId: null };
    for (const listener of [...listeners]) {
      try {
        listener(sessionId, event);
      } catch {
        // un listener caido no debe frenar el run
      }
    }
  }

  function start(sessionId) {
    if (runs.has(sessionId)) return null;
    const controller = new AbortController();
    const run = { sessionId, controller, subscribers: new Set(), lastEvent: null, startedAt: Date.now() };
    runs.set(sessionId, run);
    store.clearSessionEvents(sessionId);
    announce(sessionId, 'start', { at: run.startedAt });
    return run;
  }

  function finish(sessionId) {
    const run = runs.get(sessionId);
    if (!run) return;
    run.subscribers.clear();
    runs.delete(sessionId);
    announce(sessionId, 'end', { durationMs: Date.now() - run.startedAt });
    settleIdle(sessionId);
  }

  function cancel(sessionId) {
    runs.get(sessionId)?.controller.abort();
  }

  /**
   * Cancela todos los runs. **No** vacia el mapa: cada run se desenrolla solo
   * (el abort llega al provider y a las tools) y termina llamando a `finish()`.
   * Devuelve las promesas de los runs, para que el cierre del server pueda
   * esperar a que terminen antes de cerrar la base (si no, un run vivo escribe
   * sobre una base ya cerrada).
   */
  function cancelAll() {
    const active = [...runs.values()];
    for (const run of active) run.controller.abort();
    return active.map((run) => waitForIdle(run.sessionId));
  }

  /**
   * Promesa que resuelve cuando el run de la sesion ya no esta activo. Sirve
   * para "interrumpir": cancelar el run actual y esperar a que se desenrolle
   * antes de arrancar el siguiente (si no, `start` devuelve null y se pierde).
   */
  function waitForIdle(sessionId) {
    if (!runs.has(sessionId)) return Promise.resolve();
    return new Promise((resolve) => {
      const waiters = idleWaiters.get(sessionId) ?? [];
      waiters.push(resolve);
      idleWaiters.set(sessionId, waiters);
    });
  }

  function isActive(sessionId) {
    return runs.has(sessionId);
  }

  function signal(sessionId) {
    return runs.get(sessionId)?.controller.signal;
  }

  function subscribe(sessionId, fn) {
    const run = runs.get(sessionId);
    if (!run) return () => {};
    run.subscribers.add(fn);
    return () => run.subscribers.delete(fn);
  }

  function activeSessions() {
    return [...runs.keys()];
  }

  /** Suscriptor global de todos los runs (usado por los canales). */
  function subscribeAll(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return { emit, start, finish, cancel, cancelAll, isActive, waitForIdle, signal, subscribe, subscribeAll, activeSessions };
}
