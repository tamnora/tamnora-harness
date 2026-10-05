// Shared MCP helpers used by both transports (HTTP and stdio).

import { redactSecrets } from '../redact.js';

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
  if (typeof result.content === 'string') return redactSecrets(result.content);
  if (Array.isArray(result.content)) {
    const text = result.content
      .map((c) => (c.type === 'text' ? c.text : `[${c.type}]`))
      .join('\n');
    return redactSecrets(result.isError ? `Error: ${text}` : text);
  }
  return redactSecrets(JSON.stringify(result));
}

/** Flatten a `resources/read` result into plain text. */
export function mcpResourceToText(result) {
  const contents = result?.contents ?? [];
  if (!contents.length) return '(recurso vacío)';
  return redactSecrets(
    contents
      .map((c) => {
        if (typeof c.text === 'string') return c.text;
        if (c.blob) return `[binario ${c.mimeType ?? ''} ${c.blob.length}b64]`;
        return JSON.stringify(c);
      })
      .join('\n')
  );
}

/** Flatten a `prompts/get` result into plain text. */
export function mcpPromptToText(result) {
  if (!result) return '';
  const parts = [];
  if (result.description) parts.push(result.description);
  for (const message of result.messages ?? []) {
    const content =
      typeof message.content === 'string'
        ? message.content
        : (message.content?.text ?? JSON.stringify(message.content));
    parts.push(`[${message.role}] ${content}`);
  }
  return redactSecrets(parts.join('\n')) || '(prompt vacío)';
}

/** Text summary of a `resources/list` result. */
export function formatResources(resources = []) {
  if (!resources.length) return '(sin recursos)';
  return resources
    .map((r) => `${r.uri}  ${r.name ?? ''}${r.mimeType ? `  [${r.mimeType}]` : ''}`.trim())
    .join('\n');
}

/** Text summary of a `prompts/list` result. */
export function formatPrompts(prompts = []) {
  if (!prompts.length) return '(sin prompts)';
  return prompts
    .map((p) => {
      const args = (p.arguments ?? []).map((a) => a.name).join(', ');
      return `${p.name}${args ? ` (${args})` : ''}  ${p.description ?? ''}`.trim();
    })
    .join('\n');
}
