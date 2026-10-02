import { buildMcpRegistry, mcpTransport } from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

function safeTransport(server) {
  try {
    return mcpTransport(server);
  } catch {
    return '?';
  }
}

function listServers(ctx) {
  return ctx.mergedMcpServers().map((server) => ({
    id: server.id,
    name: server.name ?? server.id,
    transport: safeTransport(server),
    enabled: server.enabled !== false,
    source: server.source ?? 'config',
    command: server.command ?? null,
    args: Array.isArray(server.args) ? server.args : [],
    url: server.url ?? null,
    env: server.env ?? null,
  }));
}

function parseServer(body, id) {
  const transport = body.transport === 'http' ? 'http' : 'stdio';
  const command = String(body.command ?? '').trim();
  const url = String(body.url ?? '').trim();
  if (transport === 'stdio' && !command) throw new Error('Un servidor stdio necesita "command".');
  if (transport === 'http' && !url) throw new Error('Un servidor http necesita "url".');
  const args = Array.isArray(body.args)
    ? body.args.map((a) => String(a))
    : String(body.args ?? '')
        .split(/\s+/)
        .filter(Boolean);
  return {
    id,
    name: String(body.name ?? id).trim() || id,
    transport,
    command: transport === 'stdio' ? command : null,
    url: transport === 'http' ? url : null,
    enabled: body.enabled !== false,
    config: { args, env: body.env ?? null },
  };
}

export function registerMcp(route, ctx) {
  route('GET', '/api/mcp', async ({ res, query }) => {
    const servers = listServers(ctx);

    if (query.get('connect')) {
      const connectable = ctx.mergedMcpServers().filter((s) => s.enabled !== false);
      const registry = await buildMcpRegistry(connectable);
      try {
        for (const server of servers) {
          const session = registry.sessions.find((s) => s.server.id === server.id);
          const failure = registry.errors.find((e) => e.server.id === server.id);
          server.ok = !failure;
          server.error = failure?.error;
          server.tools = (session?.tools ?? []).map((t) => ({
            name: t.name,
            description: t.description,
          }));
          server.resources = (session?.resources ?? []).map((r) => ({
            uri: r.uri,
            name: r.name,
            mimeType: r.mimeType,
          }));
          server.prompts = (session?.prompts ?? []).map((p) => ({
            name: p.name,
            description: p.description,
          }));
        }
      } finally {
        registry.close();
      }
    }

    sendJson(res, 200, { servers });
  });

  route('PUT', '/api/mcp/servers/:id', async ({ req, res, params }) => {
    const id = String(params.id);
    if (!ID_PATTERN.test(id)) return sendError(res, 400, 'Id de servidor inválido.');
    const body = await readJson(req);
    let record;
    try {
      record = parseServer(body, id);
    } catch (error) {
      return sendError(res, 400, error.message);
    }
    ctx.store.saveMcpServer(record);
    await ctx.reloadMcp();
    sendJson(res, 200, { servers: listServers(ctx) });
  });

  route('DELETE', '/api/mcp/servers/:id', async ({ res, params }) => {
    const id = String(params.id);
    const stored = ctx.store.listMcpServers().some((s) => s.id === id);
    if (!stored) return sendError(res, 404, 'Ese servidor está definido en tamnora.json y no se borra desde acá.');
    ctx.store.deleteMcpServer(id);
    await ctx.reloadMcp();
    sendJson(res, 200, { servers: listServers(ctx) });
  });

  route('POST', '/api/mcp/reload', async ({ res }) => {
    await ctx.reloadMcp();
    sendJson(res, 200, { ok: true, servers: listServers(ctx) });
  });
}
