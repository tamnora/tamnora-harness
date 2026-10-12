// MCP client entry point: picks the transport (HTTP or stdio) and builds a
// single tool registry from every enabled server.

import { connectMcpHttpServer } from './http.js';
import { connectMcpStdioServer } from './stdio.js';
import {
  qualifiedToolName,
  mcpToolToDefinition,
  formatResources,
  formatPrompts,
} from './common.js';

export { connectMcpHttpServer } from './http.js';
export { connectMcpStdioServer, childEnv } from './stdio.js';
export {
  PROTOCOL_VERSION,
  CLIENT_INFO,
  qualifiedToolName,
  mcpToolToDefinition,
  mcpResultToText,
  mcpResourceToText,
  mcpPromptToText,
  formatResources,
  formatPrompts,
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

function syntheticDefinition(name, description, parameters) {
  return {
    type: 'function',
    function: {
      name,
      description,
      parameters: parameters ?? { type: 'object', properties: {} },
    },
  };
}

/**
 * Connect to every enabled server and build a single registry:
 *  - OpenAI-schema definitions for the servers' tools, plus a synthetic
 *    `list_resources` / `read_resource` / `list_prompts` / `get_prompt` pair
 *    per server that advertises the capability;
 *  - a router for calls (reconnecting a dead stdio session once).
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
  const tools = [];
  const sessions = [];
  const errors = [];

  const add = (server, name, definition, call) => {
    map.set(name, call);
    definitions.push(definition);
    tools.push({
      name,
      server: server.id,
      serverName: server.name ?? server.id,
      description: definition.function?.description ?? '',
    });
  };

  for (const r of results) {
    if (r.error) {
      errors.push({ server: r.server, error: r.error });
      continue;
    }
    const { server, session } = r;
    sessions.push(session);
    const holder = { server, session };

    const reconnect = async () => {
      const current = holder.session;
      if (current.alive && !current.alive()) {
        try {
          holder.session = await connectMcpServer(holder.server, { signal });
        } catch {
          /* keep the dead session */
        }
      }
      return holder.session;
    };

    for (const tool of session.tools ?? []) {
      const name = qualifiedToolName(server.id, tool.name);
      add(server, name, mcpToolToDefinition(tool, server, name), async (args) => (await reconnect()).callTool(tool.name, args));
    }

    if (session.capabilities?.resources || session.resources?.length) {
      const label = server.name ?? server.id;
      const listName = qualifiedToolName(server.id, 'list_resources');
      add(
        server,
        listName,
        syntheticDefinition(listName, `Lista los recursos MCP del servidor ${label}.`),
        async () => formatResources(await (await reconnect()).listResources())
      );
      const readName = qualifiedToolName(server.id, 'read_resource');
      add(
        server,
        readName,
        syntheticDefinition(readName, `Lee un recurso MCP del servidor ${label} a partir de su uri.`, {
          type: 'object',
          properties: { uri: { type: 'string', description: 'URI del recurso' } },
          required: ['uri'],
        }),
        async (args) => (await reconnect()).readResource(args.uri)
      );
    }

    if (session.capabilities?.prompts || session.prompts?.length) {
      const label = server.name ?? server.id;
      const listName = qualifiedToolName(server.id, 'list_prompts');
      add(
        server,
        listName,
        syntheticDefinition(listName, `Lista los prompts MCP del servidor ${label}.`),
        async () => formatPrompts(await (await reconnect()).listPrompts())
      );
      const getName = qualifiedToolName(server.id, 'get_prompt');
      add(
        server,
        getName,
        syntheticDefinition(getName, `Obtiene un prompt MCP del servidor ${label}.`, {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Nombre del prompt' },
            arguments: { type: 'object', description: 'Argumentos del prompt' },
          },
          required: ['name'],
        }),
        async (args) => (await reconnect()).getPrompt(args.name, args.arguments)
      );
    }
  }

  return {
    definitions,
    tools,
    sessions,
    errors,
    resources: sessions.flatMap((s) => s.resources ?? []),
    prompts: sessions.flatMap((s) => s.prompts ?? []),
    handles: (name) => map.has(name),
    call: async (name, args = {}) => {
      const handler = map.get(name);
      if (!handler) throw new Error(`Herramienta MCP desconocida: ${name}`);
      return handler(args);
    },
    close: () => {
      for (const session of sessions) session.close?.();
    },
  };
}
