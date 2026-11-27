import { sendJson } from '../lib/http.js';
import { TOOL_NAMES, evaluatePermission, resolveMode } from '../lib/core.js';
import { sessionState, awaitingBySession } from '../lib/sessionView.js';

/** Cuantas sesiones recientes viajan (son las del panel, no la lista entera). */
const RECENT = 6;

/**
 * Vista Resumen de la consola: los agregados reales de la casa (sesiones,
 * turnos, tokens, tools mas usadas y proyectos) mas el estado del agente (tools
 * del modo activo y proveedores). Todo sale de la base, nada es de ejemplo.
 */
export function registerSummary(route, ctx) {
  route('GET', '/api/summary', ({ res, query }) => {
    const days = Math.min(Math.max(Number(query.get('days')) || 14, 1), 90);
    const stats = ctx.store.summaryStats({ days });
    const mode = resolveMode(ctx.effectiveMode());
    const tools = Array.isArray(mode.tools) ? mode.tools : TOOL_NAMES;
    const permissions = ctx.effectivePermissions();
    const providers = ctx.store.listProviders();
    const awaiting = awaitingBySession([...ctx.approvals.list(), ...ctx.questions.list()]);
    const recentSessions = ctx.store.listSessions(RECENT).map((session) => ({
      ...sessionState(session, ctx, awaiting.get(session.id) ?? 0),
      tokens: ctx.store.sessionTokens(session.id),
    }));
    const yesterday = stats.turns.days.at(-2)?.turns ?? 0;
    sendJson(res, 200, {
      ...stats,
      turns: { ...stats.turns, yesterday },
      tools: {
        total: tools.length,
        ask: tools.filter((name) => evaluatePermission(name, {}, permissions) === 'ask').length,
        mode: mode.id,
      },
      providers: {
        total: providers.length,
        enabled: providers.filter((provider) => provider.enabled).length,
        active: ctx.store.getSetting('activeProvider') || null,
      },
      recentSessions,
      now: Date.now(),
    });
  });
}
