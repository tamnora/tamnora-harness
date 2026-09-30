// Minimal MCP (Model Context Protocol) client over the Streamable HTTP
// transport. Works in the browser and in Node. stdio transports are not
// supported: they require a local process/bridge outside an SPA.

const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: 'tamnora-chat', version: '1.0.0' };

let rpcCounter = 0;
const nextId = () => ++rpcCounter;

async function rpc(url, { sessionId, method, params, id, notification, signal }) {
  const body = notification
    ? { jsonrpc: '2.0', method, params }
    : { jsonrpc: '2.0', id: id ?? nextId(), method, params };

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });
  const nextSessionId = res.headers.get('Mcp-Session-Id') ?? sessionId;

  if (notification) return { sessionId: nextSessionId };
  if (!res.ok) throw new Error(`MCP HTTP ${res.status} ${res.statusText}`);

  const contentType = res.headers.get('content-type') ?? '';
  const payload = contentType.includes('text/event-stream')
    ? parseSsePayload(await res.text())
    : await res.json();

  if (payload?.error) throw new Error(payload.error.message ?? 'MCP error');
  return { sessionId: nextSessionId, result: payload?.result };
}

function parseSsePayload(text) {
  for (const event of text.split(/\r?\n\r?\n/)) {
    for (const line of event.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      try {
        const parsed = JSON.parse(data);
        if (parsed.result !== undefined || parsed.error !== undefined) return parsed;
      } catch {
        // ignore non-JSON data lines
      }
    }
  }
  throw new Error('MCP: la respuesta SSE no contiene un resultado');
}

/**
 * Open a session against an MCP server and list its tools.
 * @param {{id:string, name?:string, url:string}} server
 */
export async function connectMcpServer(server, { signal } = {}) {
  const { url } = server;

  const init = await rpc(url, {
    method: 'initialize',
    id: 1,
    signal,
    params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
  });

  const sessionId = init.sessionId;
  await rpc(url, { sessionId, method: 'notifications/initialized', notification: true, signal });

  const listed = await rpc(url, { sessionId, method: 'tools/list', params: {}, id: 2, signal });
  const tools = listed.result?.tools ?? [];

  return {
    server,
    sessionId,
    tools,
    async callTool(name, args) {
      const res = await rpc(url, {
        sessionId,
        method: 'tools/call',
        id: 3,
        params: { name, arguments: args ?? {} },
        signal,
      });
      return mcpResultToText(res.result);
    },
  };
}

export function qualifiedToolName(serverId, toolName) {
  const prefix = String(serverId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 20);
  return `mcp__${prefix}__${toolName}`.slice(0, 64);
}

export function mcpToolToDefinition(tool, server, qualifiedName) {
  return {
    type: 'function',
    function: {
      name: qualifiedName,
      description:
        tool.description ||
        `MCP tool "${tool.name}" del servidor ${server.name ?? server.id}`,
      parameters: tool.inputSchema ?? { type: 'object', properties: {} },
    },
  };
}

function mcpResultToText(result) {
  if (!result) return '';
  if (typeof result.content === 'string') return result.content;
  if (Array.isArray(result.content)) {
    const text = result.content
      .map((c) => (c.type === 'text' ? c.text : `[${c.type}]`))
      .join('\n');
    return result.isError ? `Error: ${text}` : text;
  }
  return JSON.stringify(result);
}

/**
 * Connect to every enabled server and build a single tool registry:
 * a list of OpenAI-schema definitions plus a router for tool calls.
 */
export async function buildMcpRegistry(servers = [], { signal } = {}) {
  const enabled = servers.filter((s) => s.enabled);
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
  };
}
