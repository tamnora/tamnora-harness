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
    for (const listener of [...listeners]) {
      try {
        listener(sessionId, event);
      } catch {
        // un listener caido no debe frenar el run
      }
    }
    return event;
  }

  function start(sessionId) {
    if (runs.has(sessionId)) return null;
    const controller = new AbortController();
    const run = { sessionId, controller, subscribers: new Set(), lastEvent: null, startedAt: Date.now() };
    runs.set(sessionId, run);
    store.clearSessionEvents(sessionId);
    return run;
  }

  function finish(sessionId) {
    const run = runs.get(sessionId);
    if (!run) return;
    run.subscribers.clear();
    runs.delete(sessionId);
  }

  function cancel(sessionId) {
    runs.get(sessionId)?.controller.abort();
  }

  function cancelAll() {
    for (const run of runs.values()) run.controller.abort();
    runs.clear();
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

  return { emit, start, finish, cancel, cancelAll, isActive, signal, subscribe, subscribeAll, activeSessions };
}
