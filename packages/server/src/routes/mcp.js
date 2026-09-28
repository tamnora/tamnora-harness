import { buildMcpRegistry, mcpTransport } from '../lib/core.js';
import { sendJson } from '../lib/http.js';

function safeTransport(server) {
  try {
    return mcpTransport(server);
  } catch {
    return '?';
  }
}

export function registerMcp(route, ctx) {
  route('GET', '/api/mcp', async ({ res, query }) => {
    const servers = (ctx.config.mcp ?? []).map((server) => ({
      id: server.id,
      name: server.name,
      transport: safeTransport(server),
      enabled: server.enabled !== false,
    }));

    if (query.get('connect')) {
      const registry = await buildMcpRegistry(ctx.config.mcp ?? []);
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
        }
      } finally {
        registry.close();
      }
    }

    sendJson(res, 200, { servers });
  });
}
