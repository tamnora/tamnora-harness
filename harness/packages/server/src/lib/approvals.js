/**
 * Broker for interactive tool approvals. The chat route registers a pending
 * request (`ask`) and awaits it while the SSE stream emits a `permission`
 * event; the console answers by POSTing to `/api/permissions/:id`, which calls
 * `decide`. Requests that nobody answers expire to `false` (deny).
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
    /** Register a pending request; resolves to a boolean decision. */
    ask(id) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => settle(id, false), timeoutMs);
        timer.unref?.();
        pending.set(id, { resolve, timer });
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

    /** Deny everything still pending (used on shutdown). */
    cancelAll() {
      for (const id of [...pending.keys()]) settle(id, false);
    },

    get pending() {
      return pending.size;
    },
  };
}
