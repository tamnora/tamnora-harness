#!/usr/bin/env node
// Minimal, zero-dependency MCP server over stdio, for testing the harness.
//
// Tools: `echo` (returns the text) and `add` (sums two numbers).
// Resources: `echo://welcome`. Prompts: `saludo` (arg `nombre`).
// Only JSON-RPC messages go to stdout; logs go to stderr.

import readline from 'node:readline';

const SERVER_INFO = { name: 'echo', version: '1.0.0' };

const RESOURCES = [{ uri: 'echo://welcome', name: 'Bienvenida', mimeType: 'text/plain' }];
const RESOURCE_TEXT = { 'echo://welcome': 'Hola desde el MCP echo.' };

const PROMPTS = [
  {
    name: 'saludo',
    description: 'Genera un saludo para una persona.',
    arguments: [{ name: 'nombre', description: 'Nombre', required: true }],
  },
];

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
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-06-18',
        capabilities: { tools: {}, resources: {}, prompts: {} },
        serverInfo: SERVER_INFO,
      },
    };
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') return { jsonrpc: '2.0', id, result: callTool(params?.name, params?.arguments) };
  if (method === 'resources/list') return { jsonrpc: '2.0', id, result: { resources: RESOURCES } };
  if (method === 'resources/read') {
    const uri = params?.uri;
    if (!(uri in RESOURCE_TEXT)) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: `recurso desconocido: ${uri}` } };
    }
    return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'text/plain', text: RESOURCE_TEXT[uri] }] } };
  }
  if (method === 'prompts/list') return { jsonrpc: '2.0', id, result: { prompts: PROMPTS } };
  if (method === 'prompts/get') {
    const nombre = params?.arguments?.nombre ?? '';
    return {
      jsonrpc: '2.0',
      id,
      result: {
        description: 'Saludo',
        messages: [{ role: 'user', content: { type: 'text', text: `Hola ${nombre}!` } }],
      },
    };
  }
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
