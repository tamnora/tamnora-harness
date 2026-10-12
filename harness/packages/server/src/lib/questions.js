/**
 * Broker para formularios interactivos (`ask_user`). El chat registra un pedido
 * pendiente (`ask`) y lo espera mientras el SSE emite un evento `question`; la
 * consola responde con `POST /api/questions/:askId`, que llama a `answer`. Los
 * pedidos que nadie contesta expiran como cancelados.
 *
 * Igual que `approvals`, guarda el `meta` (sessionId, title, questions) para que
 * un cliente **sin** stream abierto sepa que hay un formulario esperando.
 *
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs] - how long to wait before cancelling
 */
export function createQuestionBroker({ timeoutMs = 900000 } = {}) {
  const pending = new Map();

  function settle(id, answers, ok) {
    const entry = pending.get(id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    pending.delete(id);
    entry.resolve({ ok, answers: answers ?? null });
    return true;
  }

  return {
    /** Register a pending form; resolves to `{ ok, answers }`. */
    ask(id, meta = {}) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => settle(id, null, false), timeoutMs);
        timer.unref?.();
        pending.set(id, { resolve, timer, requestedAt: Date.now(), ...meta });
      });
    },

    /** Answer a pending form. Returns false if it expired or is unknown. */
    answer(id, answers) {
      return settle(id, answers, true);
    },

    /** Cancel every pending form of a session (used when the run stops). */
    cancelForSession(sessionId) {
      for (const [id, entry] of pending) {
        if (entry.sessionId === sessionId) settle(id, null, false);
      }
    },

    /** Cancel everything still pending (used on shutdown). */
    cancelAll() {
      for (const id of [...pending.keys()]) settle(id, null, false);
    },

    /** Lo que sigue esperando, para que cualquier cliente pueda mostrarlo. */
    list({ sessionId } = {}) {
      const items = [];
      for (const [askId, entry] of pending) {
        if (sessionId !== undefined && entry.sessionId !== sessionId) continue;
        items.push({
          askId,
          sessionId: entry.sessionId ?? null,
          title: entry.title ?? '',
          questions: entry.questions ?? [],
          requestedAt: entry.requestedAt,
        });
      }
      return items.sort((a, b) => a.requestedAt - b.requestedAt);
    },

    get pending() {
      return pending.size;
    },
  };
}
