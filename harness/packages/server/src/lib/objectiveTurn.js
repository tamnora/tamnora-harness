// Agente por objetivo en los canales que no son la consola (Telegram, scheduler
// y REPL). La consola lo cablea en `routes/chat.js` porque necesita eventos SSE;
// el resto comparte lo de aca para no tener tres copias de la misma regla:
//
//  - de donde sale el objetivo (la sesion),
//  - cuando corre (solo en modo Autonomo),
//  - como se guarda el informe (un mensaje `name: 'objective'`).

import { resolveMode } from './core.js';
import { readObjective } from './objectives.js';

/**
 * El objetivo de la sesion, pero **solo** si el modo es `autonomo`. Fuera de ese
 * modo se ignora a proposito: volver a Build no debe arrastrar una verificacion
 * invisible, igual que en la consola.
 *
 * @param {object} session - registro de la sesion (`meta.objective`, `meta.mode`)
 * @param {string} [modeId] - modo efectivo del turno (pisa el de la sesion)
 */
export function objectiveForSession(session, modeId = '') {
  const mode = resolveMode(modeId || session?.meta?.mode || 'agent');
  if (mode.id !== 'autonomo') return null;
  return readObjective(session?.meta?.objective);
}

/** Informe de la verificacion, con la forma que dibuja la consola. */
export function objectiveView(objective, outcome) {
  if (!objective || !outcome) return null;
  return {
    goal: objective.goal,
    attempts: outcome.attempts,
    met: outcome.stopReason === 'objective_met',
    results: outcome.results,
  };
}

/**
 * Guarda el informe como mensaje propio. `liveHistory` lo excluye del contexto
 * del modelo (el informe ya viaja en la respuesta), y la consola lo dibuja como
 * tarjeta al recargar.
 */
export function saveObjectiveReport(store, sessionId, view, channel = '') {
  if (!view) return;
  store.addMessage(sessionId, {
    role: 'assistant',
    name: 'objective',
    mode: 'objective',
    content: JSON.stringify(view),
    ...(channel ? { channel } : {}),
  });
}

/**
 * Texto de cierre para el usuario: lo que el modelo dijo + el informe de
 * verificacion. Es la respuesta final cuando hay objetivo, porque lo que importa
 * es que se midio y que no.
 */
export function objectiveReply(content, report) {
  return [content, report].filter(Boolean).join('\n\n');
}
