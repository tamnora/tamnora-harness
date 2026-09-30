import { readJson, sendJson, sendError } from '../lib/http.js';
import { workspaceForRequest } from '../lib/workspace.js';

function view(session) {
  return {
    id: session.id,
    title: session.title,
    provider: session.provider,
    model: session.model,
    cwd: session.cwd,
    createdAt: session.created_at,
    updatedAt: session.updated_at,
  };
}

export function registerSessions(route, ctx) {
  route('GET', '/api/sessions', ({ res }) => {
    sendJson(res, 200, { sessions: ctx.store.listSessions(50).map(view) });
  });

  route('POST', '/api/sessions', async ({ req, res }) => {
    const body = await readJson(req);
    let cwd;
    try {
      cwd = workspaceForRequest({ req, raw: body.cwd, fallback: ctx.cwd });
    } catch (error) {
      return sendError(res, 400, error.message);
    }
    const id = ctx.store.createSession({
      title: String(body.title || 'Nueva sesión').slice(0, 80),
      provider: body.provider || ctx.config.provider,
      model: body.model || ctx.config.model,
      cwd,
    });
    sendJson(res, 201, { session: view(ctx.store.getSession(id)) });
  });

  route('GET', '/api/sessions/:id', ({ res, params }) => {
    const session = ctx.store.getSession(params.id);
    if (!session) return sendError(res, 404, 'Sesión no encontrada.');
    sendJson(res, 200, { session: view(session), messages: ctx.store.getMessages(params.id) });
  });

  route('DELETE', '/api/sessions/:id', ({ res, params }) => {
    if (!ctx.store.getSession(params.id)) return sendError(res, 404, 'Sesión no encontrada.');
    ctx.store.deleteSession(params.id);
    sendJson(res, 200, { ok: true });
  });
}
