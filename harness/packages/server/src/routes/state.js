import { sendJson } from '../lib/http.js';
import { sessionState, awaitingBySession } from '../lib/sessionView.js';

/**
 * Snapshot de todo lo que el cliente necesita para reconciliar, en un solo
 * request.
 *
 * Este endpoint es la **verdad**: los streams SSE son un atajo de latencia que
 * se cae en cualquier enlace movil (y que iOS corta cuando manda la pestana a
 * background). Por eso no lleva mensajes ni tool results — solo liveness, que es
 * chico y se puede pedir seguido. El detalle de una sesion sigue bajo demanda
 * en `/api/sessions/:id`.
 */
export function registerState(route, ctx) {
  route('GET', '/api/state', ({ res }) => {
    const permissions = ctx.approvals.list();
    const questions = ctx.questions.list();
    const awaiting = awaitingBySession([...permissions, ...questions]);
    const sessions = ctx.store.listSessions(50, { excludeScheduler: true }).map((session) => sessionState(session, ctx, awaiting.get(session.id) ?? 0));
    sendJson(res, 200, {
      sessions,
      permissions: permissions.map(({ askId, sessionId, name, args, requestedAt }) => ({
        askId,
        sessionId,
        name,
        args,
        requestedAt,
      })),
      questions: questions.map(({ askId, sessionId, title, requestedAt }) => ({
        askId,
        sessionId,
        title,
        requestedAt,
      })),
      // Trabajos en segundo plano: la consola pinta la barra con esto (y se
      // recupera sola tras dormirse la tablet). Ver `docs/coordinador.md`.
      jobs: ctx.jobs?.list?.() ?? [],
      // Para que el cliente pueda detectar que el server va en otro reloj.
      now: Date.now(),
    });
  });
}