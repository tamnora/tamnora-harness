import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  buildMcpRegistry,
  childEnv,
  connectMcpStdioServer,
  mcpResultToText,
  mcpTransport,
} from '../src/index.js';

const STDIO_SERVER = `
import readline from 'node:readline';
const TOOLS = [
  { name: 'echo', description: 'eco', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
];
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  let r = null;
  if (m.method === 'initialize') r = { jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: 't', version: '1' } } };
  else if (m.method === 'tools/list') r = { jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } };
  else if (m.method === 'tools/call') r = { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'echo: ' + (m.params.arguments?.text ?? '') }] } };
  else if (m.method === 'resources/list') r = { jsonrpc: '2.0', id: m.id, result: { resources: [{ uri: 'mem://x', name: 'x' }] } };
  else if (m.method === 'resources/read') r = { jsonrpc: '2.0', id: m.id, result: { contents: [{ uri: m.params.uri, text: 'contenido' }] } };
  else if (m.method === 'prompts/list') r = { jsonrpc: '2.0', id: m.id, result: { prompts: [{ name: 'p' }] } };
  else if (m.method === 'prompts/get') r = { jsonrpc: '2.0', id: m.id, result: { messages: [{ role: 'user', content: { type: 'text', text: 'prompt!' } }] } };
  if (r) process.stdout.write(JSON.stringify(r) + '\\n');
});
`;

async function makeStdioServer() {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-mcp-'));
  const file = path.join(dir, 'server.mjs');
  await writeFile(file, STDIO_SERVER);
  return { id: 'fake', command: process.execPath, args: [file] };
}

test('mcpTransport picks stdio vs http and rejects empty configs', () => {
  assert.equal(mcpTransport({ command: 'node' }), 'stdio');
  assert.equal(mcpTransport({ type: 'stdio', command: 'node' }), 'stdio');
  assert.equal(mcpTransport({ url: 'https://x/mcp' }), 'http');
  assert.equal(mcpTransport({ type: 'http', url: 'https://x/mcp' }), 'http');
  assert.throws(() => mcpTransport({ id: 'x' }));
});

test('connectMcpStdioServer initializes and calls a tool', async () => {
  const server = await makeStdioServer();
  const session = await connectMcpStdioServer(server);
  try {
    assert.equal(session.transport, 'stdio');
    assert.equal(session.tools.length, 1);
    assert.equal(session.tools[0].name, 'echo');
    assert.equal(await session.callTool('echo', { text: 'hola' }), 'echo: hola');
  } finally {
    session.close();
  }
});

test('buildMcpRegistry exposes qualified stdio tools and routes calls', async () => {
  const server = await makeStdioServer();
  const registry = await buildMcpRegistry([server]);
  try {
    assert.equal(registry.errors.length, 0);
    const names = registry.definitions.map((d) => d.function.name);
    assert.ok(names.includes('mcp__fake__echo'));
    assert.equal(registry.handles('mcp__fake__echo'), true);
    assert.equal(await registry.call('mcp__fake__echo', { text: 'x' }), 'echo: x');
  } finally {
    registry.close();
  }
});

test('buildMcpRegistry exposes resource and prompt tools', async () => {
  const server = await makeStdioServer();
  const registry = await buildMcpRegistry([server]);
  try {
    const names = registry.definitions.map((d) => d.function.name);
    for (const name of [
      'mcp__fake__echo',
      'mcp__fake__list_resources',
      'mcp__fake__read_resource',
      'mcp__fake__list_prompts',
      'mcp__fake__get_prompt',
    ]) {
      assert.ok(names.includes(name), `falta ${name}`);
    }
    assert.equal(registry.resources.length, 1);
    assert.equal(registry.prompts.length, 1);
    assert.match(await registry.call('mcp__fake__list_resources', {}), /mem:\/\/x/);
    assert.equal(await registry.call('mcp__fake__read_resource', { uri: 'mem://x' }), 'contenido');
    assert.match(await registry.call('mcp__fake__list_prompts', {}), /p\b/);
    assert.match(await registry.call('mcp__fake__get_prompt', { name: 'p' }), /prompt!/);
  } finally {
    registry.close();
  }
});

test('buildMcpRegistry reports a failing stdio server without throwing', async () => {
  const registry = await buildMcpRegistry([
    { id: 'bad', command: 'tamnora-command-that-does-not-exist-xyz' },
  ]);
  assert.equal(registry.definitions.length, 0);
  assert.equal(registry.errors.length, 1);
  assert.equal(registry.errors[0].server.id, 'bad');
});

test('buildMcpRegistry connects over HTTP (JSON responses)', async () => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const message = JSON.parse(body);
      if (message.method === 'notifications/initialized') {
        res.statusCode = 202;
        res.end();
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      if (message.method === 'initialize') {
        res.setHeader('Mcp-Session-Id', 'sess-1');
        res.end(
          JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: {} } })
        );
      } else if (message.method === 'tools/list') {
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: message.id,
            result: { tools: [{ name: 'ping', inputSchema: { type: 'object' } }] },
          })
        );
      } else if (message.method === 'tools/call') {
        res.end(
          JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'pong' }] } })
        );
      } else {
        res.end('{}');
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  try {
    const registry = await buildMcpRegistry([{ id: 'web', url: `http://127.0.0.1:${port}/mcp` }]);
    try {
      assert.equal(registry.errors.length, 0);
      assert.equal(registry.definitions[0].function.name, 'mcp__web__ping');
      assert.equal(await registry.call('mcp__web__ping', {}), 'pong');
    } finally {
      registry.close();
    }
  } finally {
    server.close();
  }
});

const ENV_SERVER = `
import readline from 'node:readline';
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  let r = null;
  if (m.method === 'initialize') r = { jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } };
  else if (m.method === 'tools/list') r = { jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'env', inputSchema: { type: 'object' } }] } };
  else if (m.method === 'tools/call') r = { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: String(process.env.TAMNORA_TEST_VALUE ?? '') }] } };
  if (r) process.stdout.write(JSON.stringify(r) + '\\n');
});
`;

async function makeEnvServer() {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-mcp-env-'));
  const file = path.join(dir, 'env-server.mjs');
  await writeFile(file, ENV_SERVER);
  return { id: 'env', command: process.execPath, args: [file] };
}

test('childEnv no hereda process.env por defecto y resuelve env:VAR', () => {
  process.env.TAMNORA_TEST_VALUE = 'visible123';
  try {
    assert.equal(childEnv({}).TAMNORA_TEST_VALUE, undefined);
    const declared = childEnv({ env: { VAL: 'env:TAMNORA_TEST_VALUE' } });
    assert.equal(declared.VAL, 'visible123');
    assert.equal(childEnv({ inheritEnv: true }).TAMNORA_TEST_VALUE, 'visible123');
  } finally {
    delete process.env.TAMNORA_TEST_VALUE;
  }
});

test('un MCP stdio no ve el entorno del padre salvo inheritEnv o env declarado', async () => {
  process.env.TAMNORA_TEST_VALUE = 'visible123';
  try {
    const hidden = await connectMcpStdioServer(await makeEnvServer());
    assert.equal(await hidden.callTool('env', {}), '');
    hidden.close();

    const declared = await connectMcpStdioServer({
      ...(await makeEnvServer()),
      env: { TAMNORA_TEST_VALUE: 'env:TAMNORA_TEST_VALUE' },
    });
    assert.equal(await declared.callTool('env', {}), 'visible123');
    declared.close();

    const inherited = await connectMcpStdioServer({ ...(await makeEnvServer()), inheritEnv: true });
    assert.equal(await inherited.callTool('env', {}), 'visible123');
    inherited.close();
  } finally {
    delete process.env.TAMNORA_TEST_VALUE;
  }
});

test('mcpResultToText redacta secretos del entorno', () => {
  process.env.TAMNORA_TEST_SECRET = 'ultrasecreto123';
  try {
    const text = mcpResultToText({ content: [{ type: 'text', text: 'valor=ultrasecreto123 fin' }] });
    assert.match(text, /REDACTADO/);
    assert.doesNotMatch(text, /ultrasecreto123/);
  } finally {
    delete process.env.TAMNORA_TEST_SECRET;
  }
});
