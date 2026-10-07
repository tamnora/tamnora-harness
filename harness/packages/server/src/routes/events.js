import { openSse } from '../lib/http.js';

/**
 * Canal global de eventos: un SSE por pestaña de la consola.
 *
 * Sirve para que varias ventanas (o la PC y el celular a la vez) se enteren de
 * que un run arranco en una sesion, sin tener cada una su propio stream por
 * sesion abierto.
 *
 * Solo van eventos de ciclo de vida y **los permisos**. El detalle del turno
 * sigue yendo por `/api/sessions/:id/stream`: filtrar es obligatorio, porque
 * `subscribeAll` ve cada parcial de texto de todos los runs y reenviarlos seria
 * duplicar el stream por sesion.
 *
 * Los permisos van aparte justamente porque son lo unico que, si solo viviera
 * en el stream, un cliente no suscrito a esa sesion no tendria forma de saber
 * que esta esperando una decision suya.
 *
 * Al conectar se manda `snapshot` con las sesiones que ya estan corriendo y con
 * los permisos pendientes: es lo que hace el canal auto-sanador. Si el stream se
 * corta y vuelve, el snapshot le dice al cliente que se quedo a medio camino.
 */
const GLOBAL_EVENTS = new Set(['run_start', 'run_end', 'permission', 'permission_resolved']);

export function registerEvents(route, ctx) {
  route('GET', '/api/events', ({ req, res }) => {
    const sse = openSse(req, res);
    const unsubscribe = ctx.runs.subscribeAll((sessionId, event) => {
      if (!GLOBAL_EVENTS.has(event.type)) return;
      sse.event(event.type, event.data);
    });
    sse.event('snapshot', { active: ctx.runs.activeSessions(), permissions: ctx.approvals.list() });
    req.on('close', unsubscribe);
  });
}