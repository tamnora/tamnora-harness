/**
 * Broker for interactive tool approvals. The chat route registers a pending
 * request (`ask`) and awaits it while the SSE stream emits a `permission`
 * event; the console answers by POSTing to `/api/permissions/:id`, which calls
 * `decide`. Requests that nobody answers expire to `false` (deny).
 *
 * `ask` guarda tambien los `meta` de que se pidio. Eso es lo que permite que un
 * cliente que **no** esta suscrito al stream de la sesion sepa igual que hay un
 * permiso esperando: sin esto el permiso solo existe dentro del SSE y un celular
 * sin stream no tiene forma de enterarse.
 *
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs] - how long to wait before denying
 */
export function createApprovalBroker({ timeoutMs = 300000 } = {}) {
  const pending = new Map();

  function settle(id, allow) {
    const entry = pending.get(id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    pending.delete(id);
    entry.resolve(Boolean(allow));
    return true;
  }

  return {
    /**
     * Register a pending request; resolves to a boolean decision.
     * `meta` (sessionId, name, args...) es opcional y solo sirve para poder
     * listar lo pendiente.
     */
    ask(id, meta = {}) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => settle(id, false), timeoutMs);
        timer.unref?.();
        pending.set(id, { resolve, timer, requestedAt: Date.now(), ...meta });
      });
    },

    /** Resolve a pending request. Returns false if it expired or is unknown. */
    decide(id, allow) {
      return settle(id, allow);
    },

    /** Deny every pending request in `ids` (used when the client disconnects). */
    cancel(ids) {
      for (const id of ids) settle(id, false);
    },

    /** Deny every pending request of a session (used when the user stops the run). */
    cancelForSession(sessionId) {
      for (const [id, entry] of pending) {
        if (entry.sessionId === sessionId) settle(id, false);
      }
    },

    /** Deny everything still pending (used on shutdown). */
    cancelAll() {
      for (const id of [...pending.keys()]) settle(id, false);
    },

    /**
     * Lo que sigue esperando, para que cualquier cliente pueda mostrarlo sin
     * depender de tener un stream abierto. `sessionId` filtra por sesion.
     */
    list({ sessionId } = {}) {
      const items = [];
      for (const [askId, entry] of pending) {
        if (sessionId !== undefined && entry.sessionId !== sessionId) continue;
        items.push({ askId, sessionId: entry.sessionId ?? null, name: entry.name ?? '', args: entry.args ?? {}, requestedAt: entry.requestedAt });
      }
      return items.sort((a, b) => a.requestedAt - b.requestedAt);
    },

    get pending() {
      return pending.size;
    },
  };
}
