import {
  buildMcpRegistry,
  mcpTransport,
  getMcpRegistryServer,
  registryServerToConfig,
  registryServerToCandidate,
  searchMcpRegistry,
  normalizeMcpConfig,
  MCP_CATALOG,
  mcpCatalogEntry,
  maskEnv,
  useLazyMcp,
  MCP_AUTO_THRESHOLD,
} from '../lib/core.js';
import { readJson, sendJson, sendError } from '../lib/http.js';

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;

function safeTransport(server) {
  try {
    return mcpTransport(server);
  } catch {
    return '?';
  }
}

function listServers(ctx, cwd = null) {
  return ctx.mergedMcpServers(cwd).map((server) => ({
    id: server.id,
    name: server.name ?? server.id,
    transport: safeTransport(server),
    enabled: server.enabled !== false,
    source: server.source ?? 'config',
    scope: server.scope ?? 'global',
    cwd: server.cwd ?? null,
    command: server.command ?? null,
    args: Array.isArray(server.args) ? server.args : [],
    url: server.url ?? null,
    inheritEnv: server.inheritEnv === true,
    env: maskEnv(server.env),
  }));
}

/**
 * Conserva los valores secretos que la API devuelve enmascarados (`••••…`):
 * un cliente que solo cambia `enabled` o un campo no debe pisar el secreto.
 */
function mergeEnv(existing, incoming) {
  const stored = existing?.config?.env ?? existing?.env ?? {};
  const result = {};
  for (const [key, value] of Object.entries(incoming ?? {})) {
    const text = String(value ?? '');
    result[key] = text.startsWith('••••') && stored[key] !== undefined ? stored[key] : value;
  }
  return result;
}

function parseServer(body, id, existing = null, ctx = null) {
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
  const scope = body.scope === 'project' ? 'project' : 'global';
  return {
    id,
    name: String(body.name ?? id).trim() || id,
    transport,
    command: transport === 'stdio' ? command : null,
    url: transport === 'http' ? url : null,
    enabled: body.enabled !== false,
    scope,
    cwd: scope === 'project' ? body.cwd ?? existing?.cwd ?? ctx?.cwd ?? null : null,
    config: {
      args,
      env: mergeEnv(existing, body.env),
      inheritEnv:
        body.inheritEnv === undefined
          ? Boolean(existing?.config?.inheritEnv ?? existing?.inheritEnv)
          : body.inheritEnv === true,
    },
  };
}

export function registerMcp(route, ctx) {
  route('GET', '/api/mcp', async ({ res, query }) => {
    // `?cwd=` acota a los servidores que aplican a esa carpeta (los de alcance
    // `project` solo valen para la suya).
    const target = query.get('cwd') || null;
    const servers = listServers(ctx, target);
    const mode = ctx.effectiveMcpMode();
    const pinned = ctx.effectiveMcpPinned();
    let toolCount = null;

    if (query.get('connect')) {
      const connectable = ctx.mergedMcpServers(target).filter((s) => s.enabled !== false);
      const registry = await buildMcpRegistry(connectable);
      try {
        toolCount = registry.definitions.length;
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

    sendJson(res, 200, {
      servers,
      mode,
      pinned,
      threshold: MCP_AUTO_THRESHOLD,
      toolCount,
      lazy: toolCount === null ? null : useLazyMcp(mode, toolCount, MCP_AUTO_THRESHOLD),
    });
  });

  route('GET', '/api/mcp/catalog', ({ res }) => {
    const installed = new Set(ctx.mergedMcpServers().map((s) => s.id));
    sendJson(res, 200, {
      catalog: MCP_CATALOG.map((entry) => ({
        id: entry.id,
        name: entry.name,
        description: entry.description ?? '',
        transport: entry.type === 'http' ? 'http' : 'stdio',
        command: entry.command ?? null,
        args: entry.args ?? [],
        requiredEnv: entry.requiredEnv ?? [],
        installed: installed.has(entry.id),
      })),
    });
  });

  route('GET', '/api/mcp/search', async ({ res, query }) => {
    const q = String(query.get('q') ?? '').trim();
    if (!q) return sendJson(res, 200, { results: [] });
    let servers;
    try {
      servers = await searchMcpRegistry(q, { limit: 15 });
    } catch (error) {
      return sendError(res, 502, `No pude consultar el registro MCP: ${error.message}`);
    }
    const installed = new Set(ctx.mergedMcpServers().map((s) => s.id));
    sendJson(res, 200, {
      results: servers.map(registryServerToCandidate).map((c) => ({ ...c, installed: installed.has(c.id) })),
    });
  });

  route('POST', '/api/mcp/import', async ({ req, res }) => {
    const body = await readJson(req);
    let record;
    try {
      if (body.catalog) {
        const entry = mcpCatalogEntry(String(body.catalog));
        if (!entry) return sendError(res, 404, 'Ese servidor no está en el catálogo.');
        record = entry;
      } else if (body.json !== undefined || body.config !== undefined) {
        record = normalizeMcpConfig(body.json ?? body.config, body.id);
      } else if (body.name) {
        const server = await getMcpRegistryServer(String(body.name), { strict: true });
        if (!server) return sendError(res, 404, 'No encontré ese servidor en el registro oficial.');
        record = registryServerToConfig(server);
      } else if (body.url) {
        const value = String(body.url);
        if (/registry\.modelcontextprotocol\.io/i.test(value)) {
          const name = new URL(value).searchParams.get('search') || value.split('/').filter(Boolean).pop();
          const server = await getMcpRegistryServer(name, { strict: true });
          if (!server) return sendError(res, 404, 'No encontré ese servidor en el registro oficial.');
          record = registryServerToConfig(server);
        } else if (/mcpservers\.org/i.test(value)) {
          return sendError(
            res,
            400,
            'mcpservers.org está detrás de Cloudflare y no se puede leer desde el server. Pegá el JSON del servidor (bloque "mcpServers") o usá el registro oficial (registry.modelcontextprotocol.io).'
          );
        } else {
          return sendError(res, 400, 'URL no reconocida. Usá el registro oficial o pegá el JSON.');
        }
      } else {
        return sendError(res, 400, 'Pasá "name" (registro), "json" (config) o "url".');
      }
    } catch (error) {
      return sendError(res, 400, error.message);
    }

    ctx.store.saveMcpServer({
      id: record.id,
      name: record.name,
      transport: record.type === 'http' ? 'http' : 'stdio',
      command: record.command ?? null,
      url: record.url ?? null,
      enabled: record.enabled !== false,
      config: { args: record.args ?? [], env: record.env ?? null, inheritEnv: record.inheritEnv === true },
    });
    await ctx.reloadMcp();
    sendJson(res, 200, {
      imported: record.id,
      requiredEnv: record.requiredEnv ?? [],
      servers: listServers(ctx),
    });
  });

  route('PUT', '/api/mcp/servers/:id', async ({ req, res, params }) => {
    const id = String(params.id);
    if (!ID_PATTERN.test(id)) return sendError(res, 400, 'Id de servidor inválido.');
    const body = await readJson(req);
    const existing = ctx.mergedMcpServers().find((s) => s.id === id) ?? null;
    let record;
    try {
      record = parseServer(body, id, existing, ctx);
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
