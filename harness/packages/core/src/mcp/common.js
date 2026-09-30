// Shared MCP helpers used by both transports (HTTP and stdio).

export const PROTOCOL_VERSION = '2025-06-18';
export const CLIENT_INFO = { name: 'tamnora', version: '1.0.0' };

/** Namespace an MCP tool as `mcp__<server>__<tool>`, sanitized and capped. */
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
        tool.description || `MCP tool "${tool.name}" del servidor ${server.name ?? server.id}`,
      parameters: tool.inputSchema ?? { type: 'object', properties: {} },
    },
  };
}

/** Flatten an MCP `tools/call` result into plain text for the model. */
export function mcpResultToText(result) {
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
