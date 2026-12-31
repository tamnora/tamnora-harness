import { readJson, sendJson, sendError } from '../lib/http.js';
import { normalizeEffort, resolveMode } from '../lib/core.js';
import {
  AGENT_ID_PATTERN,
  agentsView,
  findAgent,
  writeAgent,
  removeAgent,
  setAgentEnabled,
} from '../lib/agents.js';

function cleanList(value) {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) return null;
  return value.map((item) => String(item).trim()).filter(Boolean);
}

export function registerAgents(route, ctx) {
  route('GET', '/api/agents', ({ res, query }) => {
    const cwd = query.get('cwd') || ctx.cwd;
    sendJson(res, 200, { agents: agentsView(ctx, cwd) });
  });

  route('GET', '/api/agents/:id', ({ res, params }) => {
    const agent = findAgent(ctx, params.id);
    if (!agent) return sendError(res, 404, 'Subagente no encontrado.');
    sendJson(res, 200, {
      agent: {
        id: agent.id,
        name: agent.name || agent.id,
        description: agent.description || '',
        model: agent.model || '',
        provider: agent.provider || '',
        mode: agent.mode || '',
        effort: agent.effort || '',
        maxRounds: agent.maxRounds || 0,
        background: Boolean(agent.background),
        tools: agent.tools,
        skills: agent.skills,
        body: agent.body,
        removable: Boolean(agent.home),
      },
    });
  });

  route('PUT', '/api/agents/:id', async ({ req, res, params }) => {
    const id = String(params.id);
    if (!AGENT_ID_PATTERN.test(id)) return sendError(res, 400, 'Id de subagente inválido (a-z, 0-9, - y _).');
    const body = await readJson(req);
    if (!String(body.body ?? '').trim() && !String(body.description ?? '').trim()) {
      return sendError(res, 400, 'El subagente necesita un cuerpo o una descripción.');
    }
    const mode = body.mode ? resolveMode(String(body.mode)).id : '';
    const maxRounds = Number(body.maxRounds);
    // El formulario de la consola no manda `background`: si el cuerpo no lo trae,
    // se conserva el que ya tenia el AGENT.md (si no, guardar lo borraria).
    const background =
      body.background === undefined ? Boolean(findAgent(ctx, id)?.background) : Boolean(body.background);
    try {
      await writeAgent(id, {
        name: String(body.name ?? id).trim() || id,
        description: String(body.description ?? '').trim(),
        model: String(body.model ?? '').trim(),
        provider: String(body.provider ?? '').trim(),
        mode,
        effort: normalizeEffort(body.effort),
        maxRounds: Number.isFinite(maxRounds) && maxRounds > 0 ? Math.round(maxRounds) : 0,
        background,
        tools: cleanList(body.tools),
        skills: cleanList(body.skills),
        body: String(body.body ?? ''),
      });
    } catch (error) {
      return sendError(res, 500, `No se pudo guardar el subagente: ${error.message}`);
    }
    sendJson(res, 200, { agents: agentsView(ctx) });
  });

  route('DELETE', '/api/agents/:id', async ({ res, params }) => {
    const agent = findAgent(ctx, params.id);
    if (!agent) return sendError(res, 404, 'Subagente no encontrado.');
    if (!agent.home) return sendError(res, 400, 'Ese subagente vive en el workspace y no se borra desde acá.');
    await removeAgent(agent.id);
    setAgentEnabled(ctx.store, agent.id, true);
    sendJson(res, 200, { agents: agentsView(ctx) });
  });

  route('POST', '/api/agents/:id/toggle', async ({ res, params }) => {
    const agent = findAgent(ctx, params.id);
    if (!agent) return sendError(res, 404, 'Subagente no encontrado.');
    const enabled = !agentsView(ctx).find((item) => item.id === agent.id)?.enabled;
    setAgentEnabled(ctx.store, agent.id, enabled);
    sendJson(res, 200, { id: agent.id, enabled, agents: agentsView(ctx) });
  });
}
