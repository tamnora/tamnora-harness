// MCP client entry point: picks the transport (HTTP or stdio) and builds a
// single tool registry from every enabled server.

import { connectMcpHttpServer } from './http.js';
import { connectMcpStdioServer } from './stdio.js';
import { qualifiedToolName, mcpToolToDefinition } from './common.js';

export { connectMcpHttpServer } from './http.js';
export { connectMcpStdioServer } from './stdio.js';
export {
  PROTOCOL_VERSION,
  CLIENT_INFO,
  qualifiedToolName,
  mcpToolToDefinition,
  mcpResultToText,
} from './common.js';

/** Decide the transport for a server config. */
export function mcpTransport(server = {}) {
  if (server.type === 'stdio' || server.command) return 'stdio';
  if (server.type === 'http' || server.url) return 'http';
  throw new Error(`MCP: el servidor ${server.id ?? ''} necesita "url" (http) o "command" (stdio)`);
}

/** Connect to a single MCP server using the right transport. */
export async function connectMcpServer(server, opts = {}) {
  return mcpTransport(server) === 'stdio'
    ? connectMcpStdioServer(server, opts)
    : connectMcpHttpServer(server, opts);
}

/**
 * Connect to every enabled server and build a single tool registry:
 * a list of OpenAI-schema definitions plus a router for tool calls.
 */
export async function buildMcpRegistry(servers = [], { signal } = {}) {
  const enabled = servers.filter((s) => s.enabled !== false);
  const results = await Promise.all(
    enabled.map(async (server) => {
      try {
        return { server, session: await connectMcpServer(server, { signal }) };
      } catch (error) {
        return { server, error: error?.message ?? String(error) };
      }
    })
  );

  const map = new Map();
  const definitions = [];
  const sessions = [];
  const errors = [];

  for (const r of results) {
    if (r.error) {
      errors.push({ server: r.server, error: r.error });
      continue;
    }
    sessions.push(r.session);
    for (const tool of r.session.tools) {
      const qualified = qualifiedToolName(r.server.id, tool.name);
      map.set(qualified, { session: r.session, originalName: tool.name });
      definitions.push(mcpToolToDefinition(tool, r.server, qualified));
    }
  }

  return {
    definitions,
    sessions,
    errors,
    handles: (name) => map.has(name),
    call: async (name, args) => {
      const entry = map.get(name);
      if (!entry) throw new Error(`Herramienta MCP desconocida: ${name}`);
      return entry.session.callTool(entry.originalName, args);
    },
    close: () => {
      for (const session of sessions) session.close?.();
    },
  };
}
