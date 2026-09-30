#!/usr/bin/env node
// Minimal, zero-dependency MCP server over stdio, for testing the harness.
//
// Tools: `echo` (returns the text) and `add` (sums two numbers).
// Only JSON-RPC messages go to stdout; logs go to stderr.

import readline from 'node:readline';

const SERVER_INFO = { name: 'echo', version: '1.0.0' };

const TOOLS = [
  {
    name: 'echo',
    description: 'Devuelve el texto recibido, con el prefijo "echo: ".',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'Texto a repetir' } },
      required: ['text'],
    },
  },
  {
    name: 'add',
    description: 'Suma dos números y devuelve el resultado.',
    inputSchema: {
      type: 'object',
      properties: { a: { type: 'number' }, b: { type: 'number' } },
      required: ['a', 'b'],
    },
  },
];

function text(value) {
  return { content: [{ type: 'text', text: String(value) }] };
}

function callTool(name, args = {}) {
  if (name === 'echo') return text(`echo: ${args.text ?? ''}`);
  if (name === 'add') return text(Number(args.a) + Number(args.b));
  return { content: [{ type: 'text', text: `tool desconocida: ${name}` }], isError: true };
}

function handle(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: SERVER_INFO } };
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') return { jsonrpc: '2.0', id, result: callTool(params?.name, params?.arguments) };
  if (id === undefined) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `método no soportado: ${method}` } };
}

const rl = readline.createInterface({ input: process.stdin });
process.stderr.write('mcp-echo-server listo\n');
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    return;
  }
  const response = handle(message);
  if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
});
