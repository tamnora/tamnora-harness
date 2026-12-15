// Cableado del agente por objetivo al server: quien ejecuta los criterios, con la
// misma politica de permisos que la tool `bash`.

import { evaluatePermission, normalizeObjective, runCriterion } from './core.js';

/**
 * `verify` para `runObjective`: corre los criterios en el workspace de la sesion y
 * devuelve el resultado crudo (lo evalua `runObjective`).
 *
 * Los comandos pasan por la **misma politica de permisos** que la tool `bash`
 * (`allow` corre, `deny` no se ejecuta, `ask` consulta). La decision se recuerda por
 * comando: autorizar el objetivo se pregunta una vez, no en cada intento.
 *
 * @param {{root:string, approve:Function, permissions?:object, signal?:AbortSignal}} options
 */
export function createObjectiveVerifier({ root, approve, permissions = {}, signal }) {
  const granted = new Map();

  const allow = async (criterion) => {
    if (granted.has(criterion.run)) return granted.get(criterion.run);
    const decision = evaluatePermission('bash', { command: criterion.run }, permissions);
    let allowed = false;
    if (decision === 'allow') allowed = true;
    else if (decision === 'ask') {
      try {
        allowed = (await approve('bash', { command: criterion.run, objective: true })) === true;
      } catch {
        allowed = false;
      }
    }
    granted.set(criterion.run, allowed);
    return allowed;
  };

  return async function verify({ criteria }) {
    const results = [];
    for (const criterion of criteria) {
      const allowed = criterion.kind === 'run' ? await allow(criterion) : true;
      results.push(
        allowed
          ? await runCriterion(criterion, { root, signal })
          : { error: 'permiso denegado para el comando del criterio', retryable: false },
      );
    }
    return results;
  };
}

/**
 * Archivos que un intento modificó, vistos por el seam `tool.before` (las mismas
 * escrituras de las que se guarda pre-imagen). Sin esto la huella de no-progreso
 * solo mira los criterios y no distingue «está trabajando» de «está golpeando la
 * misma pared»: dos intentos que fallan igual pero tocan archivos distintos son
 * progreso.
 */
export function createAttemptFiles() {
  const files = new Set();
  return {
    files: () => [...files],
    lifecycle: (event) => {
      if (event?.type !== 'tool.before') return undefined;
      if (event.name !== 'write' && event.name !== 'edit') return undefined;
      const rel = String(event.args?.path ?? '').trim();
      if (rel) files.add(rel);
      return undefined;
    },
  };
}

/**
 * Backoff del loop del objetivo tal como lo declara `tamnora.json` (`objective`).
 * Sin la clave se usan los defaults del core. Los tests lo ponen en cero: con los
 * defaults (5 s entre intentos y 7 s por criterio que falla) dos tests de
 * objetivos se llevaban 70 s de esperas.
 */
export function objectiveBackoff(config) {
  const cfg = config?.objective ?? {};
  return {
    attemptBackoffMs: Array.isArray(cfg.attemptBackoffMs) ? cfg.attemptBackoffMs : undefined,
    verifyBackoffMs: Array.isArray(cfg.verifyBackoffMs) ? cfg.verifyBackoffMs : undefined,
  };
}

/** Normaliza lo que llega del cuerpo o de la sesion; null si no hay objetivo usable. */
export function readObjective(raw) {
  return normalizeObjective(raw);
}
