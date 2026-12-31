import { readJson, sendJson, sendError } from '../lib/http.js';
import { resolveMode, normalizeEffort } from '../lib/core.js';
import { workspaceForRequest } from '../lib/workspace.js';
import { sessionView, sessionState, awaitingBySession } from '../lib/sessionView.js';
import { summarizeSession, compactSession, SUMMARY_INSTRUCTION } from '../lib/compact.js';
import { rewindSession, checkpointTurns } from '../lib/checkpoints.js';
import { readObjective } from '../lib/objectives.js';

const OBJECTIVE_INVALID = 'Objetivo inválido: hace falta "goal" y al menos un criterio con "run" o "url".';

/**
 * Lee `objective` del cuerpo sin efectos raros: `null` lo borra y un valor que no
 * normaliza es un 400. Antes un objetivo mal escrito se guardaba como `null`, o
 * sea que un typo borraba el objetivo bueno que ya estaba.
 */
function readObjectiveBody(body) {
  if (!('objective' in body)) return { present: false };
  const value = body.objective;
  if (value === null || value === undefined) return { present: true, value: null };
  const normalized = readObjective(value);
  if (!normalized) return { present: true, error: OBJECTIVE_INVALID };
  return { present: true, value: normalized };
}

export function registerSessions(route, ctx) {
  route('GET', '/api/sessions', ({ res }) => {
    const awaiting = awaitingBySession([...ctx.approvals.list(), ...ctx.questions.list()]);
    const sessions = ctx.store.listSessions(50, { excludeScheduler: true }).map((session) => sessionState(session, ctx, awaiting.get(session.id) ?? 0));
    sendJson(res, 200, { sessions });
  });

  route('GET', '/api/search', ({ res, query }) => {
    const q = String(query.get('q') || '').trim();
    if (q.length < 2) return sendJson(res, 200, { sessions: [], messages: [] });
    const limit = Math.min(Math.max(Number(query.get('limit')) || 20, 1), 50);
    const snippet = (content) => {
      const text =
        typeof content === 'string'
          ? content
          : Array.isArray(content)
            ? content.map((part) => part?.text ?? '').join(' ')
            : JSON.stringify(content ?? '');
      return text.replace(/\s+/g, ' ').trim().slice(0, 200);
    };
    sendJson(res, 200, {
      sessions: ctx.store.searchSessions(q, limit).map(sessionView),
      messages: ctx.store.searchMessages(q, limit).map((m) => ({
        id: m.id,
        sessionId: m.sessionId,
        role: m.role,
        title: m.title,
        cwd: m.cwd,
        snippet: snippet(m.content),
      })),
    });
  });

  route('POST', '/api/sessions', async ({ req, res }) => {
    const body = await readJson(req);
    let cwd;
    try {
      cwd = workspaceForRequest({ req, raw: body.cwd, fallback: ctx.cwd });
    } catch (error) {
      return sendError(res, 400, error.message);
    }
    const meta = {};
    if (body.mode) meta.mode = resolveMode(String(body.mode)).id;
    if ('effort' in body) meta.effort = normalizeEffort(body.effort);
    // El objetivo con criterios verificables de la sesion (lo corre el chat).
    const objective = readObjectiveBody(body);
    if (objective.error) return sendError(res, 400, objective.error);
    if (objective.present) meta.objective = objective.value;
    const id = ctx.store.createSession({
      title: String(body.title || 'Nueva sesión').slice(0, 80),
      provider: body.provider || ctx.effectiveProviderId(),
      model: body.model || ctx.effectiveModel(),
      cwd,
      meta: Object.keys(meta).length ? meta : undefined,
    });
    sendJson(res, 201, { session: sessionView(ctx.store.getSession(id)) });
  });

  route('GET', '/api/sessions/:id', ({ res, params, query }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    // Sin `limit` se devuelve el historial completo (como siempre). La consola
    // pide una pagina: bajar el transcript entero en cada apertura era lo que
    // mas pesaba entrando por 4G.
    const limit = Number(query.get('limit'));
    const page = Number.isFinite(limit) && limit > 0
      ? ctx.store.getMessagesPage(params.id, { limit, before: query.get('before') })
      : null;
    sendJson(res, 200, {
      session: sessionView(session),
      tokens: ctx.store.sessionTokens(params.id),
      // `withDates`: la consola fecha cada mensaje con su `createdAt`. Es el
      // unico lugar que lo pide: el historial que va al modelo no lo lleva.
      messages: page ? page.messages : ctx.store.getMessages(params.id, { withDates: true }),
      // Solo con paginacion: si quedan mensajes mas viejos y el cursor para
      // pedirlos (rowid del mas viejo de esta pagina).
      ...(page ? { hasMore: page.hasMore, oldestCursor: page.oldestCursor } : {}),
      running: ctx.runs?.isActive(params.id) ?? false,
      // Un permiso pendiente NO se reconstruye desde los mensajes (no son
      // mensajes), asi que va aparte: sin esto, recargar la pagina dejaba el run
      // esperando una decision que no se podia tomar.
      permissions: ctx.approvals.list({ sessionId: params.id }),
      // Idem para los formularios interactivos (`ask_user`).
      questions: ctx.questions.list({ sessionId: params.id }),
    });
  });

  route('GET', '/api/sessions/:id/agents', ({ res, params }) => {
    if (!ctx.store.getSession(params.id)) return sendError(res, 404, 'Sesión no encontrada.');
    sendJson(res, 200, { agents: ctx.store.listAgents(params.id) });
  });

  route('GET', '/api/sessions/:id/tool-result', ({ res, params, query }) => {
    if (!ctx.store.getSession(params.id)) return sendError(res, 404, 'Sesión no encontrada.');
    const callId = String(query.get('callId') || '');
    if (!callId) return sendError(res, 400, 'Falta "callId".');
    const message = ctx.store.getToolMessage(params.id, callId);
    if (!message) return sendError(res, 404, 'Resultado no encontrado.');
    const content =
      typeof message.content === 'string' ? message.content : JSON.stringify(message.content, null, 2);
    sendJson(res, 200, { callId, name: message.name ?? null, content });
  });

  route('PUT', '/api/sessions/:id', async ({ req, res, params }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    const body = await readJson(req);
    const patch = {};
    if ('title' in body) patch.title = String(body.title || '').slice(0, 80) || session.title;
    // El "tipo de agente" de la sesion: cada sesion puede correr con su propio
    // proveedor/modelo/modo sin tocar el default global.
    if (body.provider) patch.provider = String(body.provider);
    if (body.model) patch.model = String(body.model);
    const meta = {};
    if ('mode' in body) meta.mode = resolveMode(String(body.mode)).id;
    if ('effort' in body) meta.effort = normalizeEffort(body.effort);
    // `objective: null` lo borra: el turno siguiente vuelve a ser uno normal.
    const objective = readObjectiveBody(body);
    if (objective.error) return sendError(res, 400, objective.error);
    if (objective.present) meta.objective = objective.value;
    if (Object.keys(meta).length) patch.meta = meta;
    ctx.store.touchSession(params.id, patch);
    sendJson(res, 200, { session: sessionView(ctx.store.getSession(params.id)) });
  });

  route('DELETE', '/api/sessions/:id/messages', ({ res, params }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    ctx.store.clearMessages(params.id);
    ctx.store.touchSession(params.id, { meta: { summary: undefined, summaryCursor: undefined } });
    sendJson(res, 200, { ok: true });
  });

  // Nota de contexto: la salida de la consola se agrega al historial sin correr
  // al modelo. El mensaje queda como `user` para que viaje en el proximo turno.
  route('POST', '/api/sessions/:id/note', async ({ req, res, params }) => {
    if (!ctx.store.getSession(params.id)) return sendError(res, 404, 'Sesión no encontrada.');
    if (ctx.runs?.isActive(params.id)) {
      return sendError(res, 409, 'Hay un run en curso en esta sesión: esperá a que termine.');
    }
    const body = await readJson(req);
    const text = String(body.text ?? '').trim();
    if (!text) return sendError(res, 400, 'Falta "text".');
    if (text.length > 64 * 1024) {
      return sendError(res, 413, 'La nota es demasiado grande (máximo 64 KB).');
    }
    const id = ctx.store.addMessage(params.id, { role: 'user', content: text, name: 'shell' });
    sendJson(res, 201, { id });
  });

  route('POST', '/api/sessions/:id/truncate', async ({ req, res, params }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    const body = await readJson(req);
    const fromId = String(body.fromId || '');
    if (!fromId) return sendError(res, 400, 'Falta "fromId".');
    const removed = ctx.store.deleteMessagesFrom(params.id, fromId);
    if (!removed) return sendError(res, 404, 'Mensaje no encontrado.');
    ctx.store.touchSession(params.id, { meta: { summary: undefined, summaryCursor: undefined } });
    sendJson(res, 200, { ok: true, removed });
  });

  route('GET', '/api/sessions/:id/checkpoints', async ({ res, params }) => {
    if (!ctx.store.getSession(params.id)) return sendError(res, 404, 'Sesión no encontrada.');
    sendJson(res, 200, { turns: await checkpointTurns(params.id) });
  });

  route('POST', '/api/sessions/:id/rewind', async ({ req, res, params }) => {
    if (!ctx.store.getSession(params.id)) return sendError(res, 404, 'Sesión no encontrada.');
    if (ctx.runs?.isActive(params.id)) return sendError(res, 409, 'Hay un run en curso en esta sesión.');
    const body = await readJson(req);
    const turn = String(body.turn || '');
    if (!turn) return sendError(res, 400, 'Falta "turn" (id del mensaje del turno).');
    const result = await rewindSession(ctx, params.id, turn);
    ctx.store.touchSession(params.id, { meta: { summary: undefined, summaryCursor: undefined } });
    sendJson(res, 200, { ok: true, ...result });
  });

  route('POST', '/api/sessions/:id/compact', async ({ res, params }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    const out = await compactSession(ctx, session);
    if (out.error) return sendError(res, out.status, out.error);
    sendJson(res, 200, { summary: out.summary, cursor: out.cursor });
  });

  route('POST', '/api/sessions/:id/summary', async ({ res, params }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    const out = await summarizeSession(ctx, session, SUMMARY_INSTRUCTION);
    if (out.error) return sendError(res, out.status, out.error);
    sendJson(res, 200, { summary: out.summary });
  });

  route('DELETE', '/api/sessions/:id', ({ res, params }) => {
    if (!ctx.store.getSession(params.id)) return sendError(res, 404, 'Sesión no encontrada.');
    ctx.store.deleteSession(params.id);
    sendJson(res, 200, { ok: true });
  });

  route('GET', '/api/projects', ({ res }) => {
    sendJson(res, 200, { projects: ctx.store.listProjects() });
  });

  route('DELETE', '/api/projects', ({ res, query }) => {
    if (!query.has('cwd')) return sendError(res, 400, 'Falta "cwd".');
    const removed = ctx.store.deleteSessionsByCwd(query.get('cwd'));
    sendJson(res, 200, { ok: true, ...removed });
  });
}
