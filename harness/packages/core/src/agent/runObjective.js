// Loop externo del objetivo: correr un intento, VERIFICAR contra los criterios y,
// si alguno falla, devolverle el informe al intento siguiente. El que decide si se
// cumplio es la verificacion, nunca el modelo. `runAgent` no interviene: el intento
// entra como una funcion inyectada, asi este loop es testeable sin proveedor.

import { allPassed, buildReport, evaluateCriterion, normalizeObjective, progressFingerprint } from './objective.js';

/** Espera entre intentos: no golpear al proveedor en un loop apretado. */
export const ATTEMPT_BACKOFF_MS = [0, 5000];
/** Espera antes de reintentar un criterio: un dev server tarda en levantar. */
export const VERIFY_BACKOFF_MS = [2000, 5000];
/**
 * Intentos **seguidos** con la misma huella antes de cortar. 2 = tres intentos
 * seguidos terminando igual (mismos criterios fallando, mismo detalle, mismos
 * archivos). No se corta a la segunda: un intento puede fallar igual mientras
 * arregla otra cosa, y recién el siguiente converge.
 */
export const NO_PROGRESS_REPEATS = 2;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function verifyOne({ criterion, verify, objective, attempt, signal, backoffMs, sleep }) {
  let result = { error: 'sin verificar' };
  for (let round = 0; ; round += 1) {
    try {
      const raw = await verify({ objective, criteria: [criterion], attempt, signal });
      result = Array.isArray(raw) ? raw[0] ?? result : raw ?? result;
    } catch (err) {
      result = { error: err?.message ?? String(err) };
    }
    const evaluated = evaluateCriterion(criterion, result);
    if (evaluated.ok || signal?.aborted || round >= backoffMs.length) return evaluated;
    // Un fallo que no va a cambiar por reintentar (p.ej. permiso denegado) no espera.
    if (result?.retryable === false) return evaluated;
    await sleep(backoffMs[round] ?? 0);
  }
}

/**
 * Verifica los criterios que todavia no pasaron (los que ya pasaron no se
 * vuelven a correr: cuestan tiempo y el intento anterior no los rompio).
 */
async function verifyAll({ objective, verify, attempt, signal, backoffMs, sleep, previous }) {
  const passed = new Set(previous.filter((r) => r?.ok).map((r) => r.id));
  const pending = objective.criteria.filter((c) => !passed.has(c.id));
  const fresh = new Map();
  for (const criterion of pending) {
    fresh.set(criterion.id, await verifyOne({ criterion, verify, objective, attempt, signal, backoffMs, sleep }));
  }
  return objective.criteria.map(
    (c) => fresh.get(c.id) ?? previous.find((r) => r?.id === c.id) ?? evaluateCriterion(c, { error: 'sin verificar' }),
  );
}

/**
 * Corre el objetivo hasta cumplirlo o agotar los intentos.
 *
 * `runAttempt({ objective, attempt, report, signal })` corre el turno del agente
 * (el informe del intento anterior viaja en `report`, vacio en el primero).
 * `verify({ objective, criteria, attempt, signal })` ejecuta esos criterios y
 * devuelve los resultados crudos, alineados con `criteria`.
 *
 * @returns {Promise<{stopReason:string, objective:object, results:object[], report:string, attempts:number, lastRun:any}>}
 */
export async function runObjective(options = {}) {
  const { runAttempt, verify, onEvent, signal } = options;
  if (typeof runAttempt !== 'function') throw new Error('runObjective necesita runAttempt');
  if (typeof verify !== 'function') throw new Error('runObjective necesita verify');
  const objective = normalizeObjective(options.objective);
  if (!objective) throw new Error('objetivo invalido: hace falta goal y al menos un criterio');
  const sleep = options.sleep ?? defaultSleep;
  const attemptBackoffMs = options.attemptBackoffMs ?? ATTEMPT_BACKOFF_MS;
  const verifyBackoffMs = options.verifyBackoffMs ?? VERIFY_BACKOFF_MS;
  const maxTokens = options.maxTokens ?? objective.maxTokens ?? 0;
  const maxDurationMs = options.maxDurationMs ?? objective.maxDurationMs ?? 0;
  const repeatLimit = options.noProgressRepeats ?? NO_PROGRESS_REPEATS;
  const now = options.now ?? (() => Date.now());
  const startedAt = now();

  let results = [];
  let report = '';
  let lastRun = null;
  let attempts = 0;
  let spentTokens = 0;
  let fingerprint = '';
  let repeats = 0;

  // `reason` dice por que se corto: agotar intentos, no avanzar o el presupuesto.
  const done = (stopReason, reason = '') => ({
    stopReason,
    reason,
    objective,
    results,
    report,
    attempts,
    lastRun,
    tokens: spentTokens,
    durationMs: Math.max(0, now() - startedAt),
  });

  /** Presupuesto del objetivo (acumulado entre intentos, no por turno). */
  const budgetExceeded = () => {
    if (maxDurationMs > 0 && now() - startedAt >= maxDurationMs) return 'duration';
    if (maxTokens > 0 && spentTokens >= maxTokens) return 'tokens';
    return '';
  };

  while (attempts < objective.maxAttempts) {
    if (signal?.aborted) return done('aborted');
    // Antes de gastar otro intento: ¿queda presupuesto y vale la pena?
    if (attempts > 0) {
      const budget = budgetExceeded();
      if (budget) {
        onEvent?.({ type: 'objective', phase: 'stop', reason: 'budget', budget });
        return done('gave_up', 'budget');
      }
    }
    const wait = attemptBackoffMs[Math.min(attempts, attemptBackoffMs.length - 1)] ?? 0;
    if (wait > 0) await sleep(wait);
    attempts += 1;
    const attempt = attempts;
    onEvent?.({ type: 'objective', phase: 'attempt', attempt, attempts: objective.maxAttempts, goal: objective.goal });

    lastRun = await runAttempt({ objective, attempt, report, signal });
    const usage = lastRun?.usage ?? null;
    if (usage) spentTokens += Number(usage.prompt_tokens ?? 0) + Number(usage.completion_tokens ?? 0);

    results = await verifyAll({ objective, verify, attempt, signal, backoffMs: verifyBackoffMs, sleep, previous: results });
    report = buildReport(objective, results, { attempt, attempts: objective.maxAttempts });
    onEvent?.({ type: 'verify', attempt, ok: allPassed(results), results });
    if (signal?.aborted) return done('aborted');
    if (allPassed(results)) return done('objective_met');

    // No-progreso entre intentos: la misma huella que el intento anterior.
    const next = progressFingerprint(results, { files: lastRun?.files });
    repeats = next === fingerprint && attempt > 1 ? repeats + 1 : 0;
    fingerprint = next;
    if (repeatLimit > 0 && repeats >= repeatLimit) {
      onEvent?.({ type: 'objective', phase: 'stop', reason: 'no_progress', attempt });
      return done('gave_up', 'no_progress');
    }
    onEvent?.({ type: 'objective', phase: 'retry', attempt, attempts: objective.maxAttempts, report });
  }

  return done('gave_up', 'attempts');
}
