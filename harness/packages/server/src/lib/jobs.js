// Trabajos en segundo plano: subagentes con vida propia (ver
// `docs/coordinador.md`). El agente de la sesion coordina y sigue charlando;
// los jobs trabajan aparte, con su propio `AbortController` y su presupuesto.
//
// Este modulo es la baranda: nadie arranca un job sin pasar por `canStart`, que
// aplica los topes. Los rechazos son texto para el modelo, no excepciones.
//
// El estado vivo (que jobs corren, su controller y su gasto) es en memoria: si
// el server se reinicia, el job muere con el (igual que un run) y la fila en
// `agents` queda con el ultimo `status` que escribio.

const DEFAULTS = {
  maxActive: 2,
  maxActiveTotal: 4,
  maxPerTurn: 3,
  maxPerSession: 20,
  maxDurationMs: 15 * 60 * 1000,
  maxTokensPerSession: 0,
};

const numberOr = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
};

/** Topes efectivos: `config.jobs` sobre los defaults (`0` = sin tope). */
export function resolveJobLimits(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    maxActive: numberOr(source.maxActive, DEFAULTS.maxActive),
    maxActiveTotal: numberOr(source.maxActiveTotal, DEFAULTS.maxActiveTotal),
    maxPerTurn: numberOr(source.maxPerTurn, DEFAULTS.maxPerTurn),
    maxPerSession: numberOr(source.maxPerSession, DEFAULTS.maxPerSession),
    maxDurationMs: numberOr(source.maxDurationMs, DEFAULTS.maxDurationMs),
    maxTokensPerSession: numberOr(source.maxTokensPerSession, DEFAULTS.maxTokensPerSession),
  };
}

/** Vista publica de un job activo (lo que viaja en `/api/jobs` y en el snapshot). */
function publicJob(job) {
  return {
    id: job.id,
    sessionId: job.sessionId,
    title: job.title,
    agent: job.agent,
    model: job.model,
    mode: job.mode,
    cwd: job.cwd,
    writable: job.writable,
    status: 'running',
    startedAt: job.startedAt,
    tokens: { input: job.tokens.input, output: job.tokens.output },
  };
}

export function createJobs({ config = {}, store = null } = {}) {
  // Los topes se leen en vivo: `tamnora.json` (config.jobs) y encima lo guardado
  // desde Ajustes (setting `jobLimits`), para que cambiarlos no pida reiniciar.
  const storedLimits = () => {
    const value = store?.getSetting?.('jobLimits');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  };
  const currentLimits = () => resolveJobLimits({ ...(config.jobs ?? {}), ...storedLimits() });

  /** Cuando termina un trabajo: `auto` = el agente avisa solo; `manual` = espera. */
  const reportMode = () => {
    const stored = store?.getSetting?.('jobReport');
    const value = String(stored ?? config.jobs?.report ?? 'auto').toLowerCase();
    return value === 'manual' ? 'manual' : 'auto';
  };
  const active = new Map(); // agentId -> job
  const listeners = new Set();
  const createdBySession = new Map(); // sessionId -> cuantos se crearon (vida del server)
  const tokensBySession = new Map(); // sessionId -> tokens acumulados de jobs

  function emit(sessionId, type, data) {
    for (const listener of [...listeners]) {
      try {
        listener(sessionId, { id: 0, type, data, agentId: null });
      } catch {
        // un suscriptor caido no frena el job
      }
    }
  }

  function activeFor(sessionId = null) {
    const all = [...active.values()];
    return sessionId ? all.filter((job) => job.sessionId === sessionId) : all;
  }

  /** Cuantos jobs se crearon en una sesion (vida del server). */
  function created(sessionId) {
    return createdBySession.get(sessionId) ?? 0;
  }

  function tokensOf(sessionId) {
    return tokensBySession.get(sessionId) ?? 0;
  }

  /**
   * ¿Se puede arrancar un job? Devuelve `{ ok: true }` o `{ ok: false, reason }`
   * con un texto que el modelo puede leer y explicar al usuario.
   * `turn` es un contador por turno (`{ count }`) que el llamador crea y descarta.
   */
  function canStart({ sessionId, turn = null, cwd = '', writable = false } = {}) {
    const limits = currentLimits();
    const mismaSesion = activeFor(sessionId);
    if (limits.maxActive > 0 && mismaSesion.length >= limits.maxActive) {
      const titulos = mismaSesion.map((job) => `"${job.title}"`).join(', ');
      return {
        ok: false,
        reason: `Tope de trabajos alcanzado: ${mismaSesion.length} activo(s) en esta sesión (${titulos}). Esperá a que terminen o pedile al usuario que los detenga.`,
      };
    }
    if (limits.maxActiveTotal > 0 && active.size >= limits.maxActiveTotal) {
      return {
        ok: false,
        reason: `Tope global de trabajos alcanzado: ${active.size} activo(s) en el harness. Esperá a que terminen.`,
      };
    }
    if (turn && limits.maxPerTurn > 0 && Number(turn.count) >= limits.maxPerTurn) {
      return {
        ok: false,
        reason: `Tope de trabajos de este turno alcanzado (${limits.maxPerTurn}).`,
      };
    }
    if (limits.maxPerSession > 0 && created(sessionId) >= limits.maxPerSession) {
      return {
        ok: false,
        reason: `Tope de trabajos de la sesión alcanzado (${limits.maxPerSession}).`,
      };
    }
    if (limits.maxTokensPerSession > 0 && tokensOf(sessionId) >= limits.maxTokensPerSession) {
      return {
        ok: false,
        reason: `Presupuesto de tokens de trabajos agotado en la sesión (${limits.maxTokensPerSession}).`,
      };
    }
    // Dos agentes escribiendo en el mismo workspace es un conflicto garantizado.
    if (writable && cwd) {
      const escritor = [...active.values()].find((job) => job.writable && job.cwd === cwd);
      if (escritor) {
        return {
          ok: false,
          reason: `Ya hay un trabajo escribiendo en esta carpeta ("${escritor.title}"). Los de solo lectura sí pueden convivir; esperá a que termine el que escribe.`,
        };
      }
    }
    return { ok: true };
  }

  /** Arranca un job: registra el controller y lo cuenta para los topes. */
  function start({ sessionId, agentId, title = '', agent = null, model = '', mode = '', cwd = '', writable = false, turn = null }) {
    const job = {
      id: agentId,
      sessionId,
      title,
      agent,
      model,
      mode,
      cwd,
      writable: Boolean(writable),
      startedAt: Date.now(),
      controller: new AbortController(),
      tokens: { input: 0, output: 0 },
    };
    active.set(agentId, job);
    createdBySession.set(sessionId, created(sessionId) + 1);
    if (turn) turn.count = Number(turn.count) + 1;
    emit(sessionId, 'job_start', publicJob(job));
    return job;
  }

  /** Suma el gasto del job al de su sesion (para `maxTokensPerSession`). */
  function addTokens(sessionId, usage) {
    const input = Number(usage?.input ?? usage?.prompt_tokens ?? 0) || 0;
    const output = Number(usage?.output ?? usage?.completion_tokens ?? 0) || 0;
    const job = activeFor(sessionId)[0];
    if (job) {
      job.tokens.input += input;
      job.tokens.output += output;
    }
    tokensBySession.set(sessionId, tokensOf(sessionId) + input + output);
  }

  function finish(agentId, extra = {}) {
    const job = active.get(agentId);
    if (!job) return null;
    active.delete(agentId);
    emit(job.sessionId, 'job_end', { ...publicJob(job), ...extra });
    if (!active.size) settleIdle();
    return job;
  }

  let idleWaiters = [];

  function settleIdle() {
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) resolve();
  }

  /** Promesa que resuelve cuando no queda ningun job activo (cierre del server). */
  function waitForIdle() {
    if (!active.size) return Promise.resolve();
    return new Promise((resolve) => idleWaiters.push(resolve));
  }

  function stop(agentId) {
    const job = active.get(agentId);
    if (!job) return false;
    job.controller.abort();
    return true;
  }

  /** Kill switch: detiene todos (o los de una sesion). Devuelve cuantos paro. */
  function stopAll({ sessionId = null } = {}) {
    const targets = activeFor(sessionId);
    for (const job of targets) job.controller.abort();
    return targets.length;
  }

  function list() {
    return activeFor().map(publicJob);
  }

  /** Terminados, del mas nuevo al mas viejo (de la base). */
  function recent({ sessionId = null, limit = 20 } = {}) {
    if (!store) return [];
    return store.listJobs({ sessionId, limit }).filter((agent) => !active.has(agent.id));
  }

  function get(agentId) {
    return active.get(agentId) ?? null;
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    get limits() {
      return currentLimits();
    },
    reportMode,
    list,
    recent,
    get,
    activeFor,
    created,
    canStart,
    start,
    finish,
    addTokens,
    stop,
    stopAll,
    subscribe,
    waitForIdle,
  };
}
