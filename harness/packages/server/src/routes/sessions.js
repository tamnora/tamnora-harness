import { runAgent } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';
import { workspaceForRequest } from '../lib/workspace.js';
import { sessionView, sessionState, awaitingBySession } from '../lib/sessionView.js';

const COMPACT_INSTRUCTION =
  'Resumí la conversación en un texto conciso que preserve decisiones tomadas, archivos tocados, hallazgos y el estado actual, para poder continuar el trabajo sin el historial completo.';

const SUMMARY_INSTRUCTION =
  'Resumí la conversación para la persona: qué se pidió, qué se hizo, decisiones tomadas, archivos o comandos relevantes y el estado actual. Sé claro y conciso, en español, sin markdown pesado.';

function sessionTranscript(messages) {
  return messages
    .map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`)
    .join('\n');
}

/**
 * Corre un resumen no destructivo de la sesión (no toca el historial).
 * Devuelve `{ summary }` o `{ error, status }`.
 */
async function summarizeSession(ctx, session, instruction) {
  const messages = ctx.store.getMessages(session.id);
  if (!messages.length) return { error: 'La sesión no tiene mensajes para resumir.', status: 400 };
  const providerId = session.provider || ctx.effectiveProviderId();
  const model = session.model || ctx.effectiveModel();
  if (!model) return { error: 'Falta el modelo para resumir.', status: 400 };

  try {
    const { provider, config } = ctx.resolveProvider({
      ...ctx.providerSettings(providerId),
      apiKey: ctx.apiKeyFor(providerId),
    });
    const result = await runAgent({
      provider,
      config,
      model,
      messages: [
        { role: 'system', content: instruction },
        { role: 'user', content: sessionTranscript(messages).slice(0, 60000) },
      ],
      tools: [],
    });
    const summary = result.content?.trim();
    if (!summary) return { error: 'El modelo no devolvió un resumen.', status: 502 };
    return { summary };
  } catch (error) {
    return { error: `No se pudo resumir: ${error?.message ?? error}`, status: 502 };
  }
}

export function registerSessions(route, ctx) {
  route('GET', '/api/sessions', ({ res }) => {
    const awaiting = awaitingBySession(ctx.approvals.list());
    const sessions = ctx.store.listSessions(50).map((session) => sessionState(session, ctx, awaiting.get(session.id) ?? 0));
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
    const meta = body.goal ? { goal: String(body.goal) } : undefined;
    const id = ctx.store.createSession({
      title: String(body.title || 'Nueva sesión').slice(0, 80),
      provider: body.provider || ctx.config.provider,
      model: body.model || ctx.config.model,
      cwd,
      meta,
    });
    sendJson(res, 201, { session: sessionView(ctx.store.getSession(id)) });
  });

  route('GET', '/api/sessions/:id', ({ res, params }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    sendJson(res, 200, {
      session: sessionView(session),
      tokens: ctx.store.sessionTokens(params.id),
      messages: ctx.store.getMessages(params.id),
      running: ctx.runs?.isActive(params.id) ?? false,
      // Un permiso pendiente NO se reconstruye desde los mensajes (no son
      // mensajes), asi que va aparte: sin esto, recargar la pagina dejaba el run
      // esperando una decision que no se podia tomar.
      permissions: ctx.approvals.list({ sessionId: params.id }),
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
    const message = ctx.store.getMessages(params.id).find((m) => m.tool_call_id === callId);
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
    if ('goal' in body) patch.meta = { goal: body.goal ? String(body.goal) : undefined };
    ctx.store.touchSession(params.id, patch);
    sendJson(res, 200, { session: sessionView(ctx.store.getSession(params.id)) });
  });

  route('DELETE', '/api/sessions/:id/messages', ({ res, params }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    ctx.store.clearMessages(params.id);
    ctx.store.touchSession(params.id, { meta: { summary: undefined } });
    sendJson(res, 200, { ok: true });
  });

  route('POST', '/api/sessions/:id/truncate', async ({ req, res, params }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    const body = await readJson(req);
    const fromId = String(body.fromId || '');
    if (!fromId) return sendError(res, 400, 'Falta "fromId".');
    const removed = ctx.store.deleteMessagesFrom(params.id, fromId);
    if (!removed) return sendError(res, 404, 'Mensaje no encontrado.');
    ctx.store.touchSession(params.id, {});
    sendJson(res, 200, { ok: true, removed });
  });

  route('POST', '/api/sessions/:id/compact', async ({ res, params }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    const out = await summarizeSession(ctx, session, COMPACT_INSTRUCTION);
    if (out.error) return sendError(res, out.status, out.error);
    ctx.store.clearMessages(params.id);
    ctx.store.touchSession(params.id, { meta: { summary: out.summary } });
    sendJson(res, 200, { summary: out.summary, messages: 0 });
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
