// Presencia de pestañas abiertas en la consola. El cliente reporta qué sesiones
// (pestañas) tiene abiertas; el canal de Telegram la usa para saber qué
// proyectos están "habilitados" para avisar (los abiertos en el chat).
//
// Es efímera a propósito: si la consola se cierra no hay un "adiós", así que
// cada entrada vence por TTL y el cliente la refresca con un latido.

const DEFAULT_TTL_MS = 90000;
const MAX_IDS = 256;

/** Tracker en memoria: sessionId -> último latido. */
export function createPresence({ ttlMs = DEFAULT_TTL_MS, now = Date.now } = {}) {
  const seen = new Map();

  const alive = (ts) => now() - ts <= ttlMs;

  const prune = () => {
    for (const [id, ts] of seen) if (!alive(ts)) seen.delete(id);
  };

  return {
    /** Marca como abiertas (vistas recién) esas sesiones. */
    touch(ids = []) {
      const ts = now();
      if (seen.size >= MAX_IDS) prune();
      // Los ids vienen del body: se acotan y se limita el lote, que un cliente
      // no pueda hacer crecer el Map sin techo.
      for (const id of [].concat(ids).slice(0, MAX_IDS)) {
        const key = String(id ?? '').slice(0, 64);
        if (key) seen.set(key, ts);
      }
      return this;
    },
    /** Marca como cerradas (quita la sesión sin esperar el TTL). */
    close(ids = []) {
      for (const id of ids) seen.delete(String(id));
      return this;
    },
    has(sessionId) {
      const id = String(sessionId ?? '');
      const ts = seen.get(id);
      if (ts === undefined) return false;
      if (!alive(ts)) {
        seen.delete(id);
        return false;
      }
      return true;
    },
    /** Ids vivos (purga los vencidos de paso). */
    ids() {
      const out = [];
      for (const [id, ts] of seen) {
        if (alive(ts)) out.push(id);
        else seen.delete(id);
      }
      return out;
    },
    clear() {
      seen.clear();
    },
  };
}
