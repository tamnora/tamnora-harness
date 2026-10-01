// MCP (Model Context Protocol) client over the Streamable HTTP transport.
// Works in Node and the browser. The stdio transport lives in `./stdio.js`.

import {
  PROTOCOL_VERSION,
  CLIENT_INFO,
  mcpResultToText,
  mcpResourceToText,
  mcpPromptToText,
} from './common.js';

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
 * Open a session against an MCP HTTP server and list its tools.
 * @param {{id:string, name?:string, url:string}} server
 */
export async function connectMcpHttpServer(server, { signal } = {}) {
  const { url } = server;

  const init = await rpc(url, {
    method: 'initialize',
    id: 1,
    signal,
    params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
  });

  const sessionId = init.sessionId;
  await rpc(url, { sessionId, method: 'notifications/initialized', notification: true, signal });

  const capabilities = init.result?.capabilities ?? {};
  const listed = await rpc(url, { sessionId, method: 'tools/list', params: {}, id: 2, signal });
  const tools = listed.result?.tools ?? [];

  let resources = [];
  if (capabilities.resources) {
    try {
      const res = await rpc(url, { sessionId, method: 'resources/list', params: {}, id: 3, signal });
      resources = res.result?.resources ?? [];
    } catch {
      resources = [];
    }
  }
  let prompts = [];
  if (capabilities.prompts) {
    try {
      const res = await rpc(url, { sessionId, method: 'prompts/list', params: {}, id: 4, signal });
      prompts = res.result?.prompts ?? [];
    } catch {
      prompts = [];
    }
  }

  return {
    server,
    transport: 'http',
    sessionId,
    capabilities,
    tools,
    resources,
    prompts,
    alive: () => true,
    async callTool(name, args) {
      const res = await rpc(url, {
        sessionId,
        method: 'tools/call',
        id: 5,
        params: { name, arguments: args ?? {} },
        signal,
      });
      return mcpResultToText(res.result);
    },
    async refreshTools() {
      const res = await rpc(url, { sessionId, method: 'tools/list', params: {}, signal });
      return res.result?.tools ?? tools;
    },
    async listResources() {
      const res = await rpc(url, { sessionId, method: 'resources/list', params: {}, signal });
      return res.result?.resources ?? resources;
    },
    async readResource(uri) {
      const res = await rpc(url, { sessionId, method: 'resources/read', params: { uri }, signal });
      return mcpResourceToText(res.result);
    },
    async listPrompts() {
      const res = await rpc(url, { sessionId, method: 'prompts/list', params: {}, signal });
      return res.result?.prompts ?? prompts;
    },
    async getPrompt(name, args) {
      const res = await rpc(url, {
        sessionId,
        method: 'prompts/get',
        params: { name, arguments: args ?? {} },
        signal,
      });
      return mcpPromptToText(res.result);
    },
    close() {},
  };
}
