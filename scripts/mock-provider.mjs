#!/usr/bin/env node
// Local mock provider for testing the Tamnora harness without network or keys.
//
// Speaks both OpenAI-compatible SSE (/v1/chat/completions) and Ollama NDJSON
// (/api/chat). Behavior:
//   - "crea <archivo> con <texto>"  → calls the `write` tool
//   - anything else                 → echoes the prompt
//
// Usage:
//   node scripts/mock-provider.mjs [--port 8790]

import http from 'node:http';

const args = process.argv.slice(2);
const portArgIndex = args.indexOf('--port');
const PORT = Number(portArgIndex >= 0 ? args[portArgIndex + 1] : process.env.MOCK_PORT ?? 8790);

function lastUserText(messages = []) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      const content = messages[i].content;
      return typeof content === 'string' ? content : JSON.stringify(content);
    }
  }
  return '';
}

function decide(messages, tools) {
  const user = lastUserText(messages);
  const hasToolResult = messages.some((m) => m.role === 'tool');
  if (hasToolResult) return { content: 'Listo. Ejecuté la herramienta.' };

  const echoMatch = user.match(/eco\s+(.+)/i);
  const echoTool = tools?.find((t) => /^mcp__.*__echo$/.test(t.function?.name));
  if (echoMatch && echoTool) {
    return { content: '', toolCall: { name: echoTool.function.name, args: { text: echoMatch[1].trim() } } };
  }

  const match = user.match(/cre(?:a|á|ar)\s+(\S+)\s+con\s+(.+)/i);
  const canWrite = tools?.some((t) => t.function?.name === 'write');
  if (match && canWrite) {
    return {
      content: '',
      toolCall: { name: 'write', args: { path: match[1], content: match[2].trim() } },
    };
  }
  return { content: `Echo: ${user}` };
}

function sendSse(res, { content, toolCall }) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  if (toolCall) {
    res.write(
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_1',
                  type: 'function',
                  function: { name: toolCall.name, arguments: JSON.stringify(toolCall.args) },
                },
              ],
            },
          },
        ],
      })}\n\n`
    );
  } else {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  }
  res.write('data: [DONE]\n\n');
  res.end();
}

function sendOllama(res, { content, toolCall }) {
  res.setHeader('Content-Type', 'application/x-ndjson');
  if (toolCall) {
    res.write(
      `${JSON.stringify({
        message: { content: '', tool_calls: [{ function: { name: toolCall.name, arguments: toolCall.args } }] },
        done: false,
      })}\n`
    );
  } else {
    res.write(`${JSON.stringify({ message: { content }, done: false })}\n`);
  }
  res.write(`${JSON.stringify({ done: true })}\n`);
  res.end();
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.endsWith('/models')) {
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({ data: [{ id: 'mock-agent', name: 'Mock Agent', architecture: { modality: 'text' } }] })
    );
    return;
  }
  if (req.method === 'GET' && req.url.endsWith('/api/tags')) {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ models: [{ name: 'mock-agent', details: { family: 'mock' } }] }));
    return;
  }
  if (req.method === 'POST' && (req.url.endsWith('/chat/completions') || req.url.endsWith('/api/chat'))) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let parsed = {};
      try {
        parsed = JSON.parse(body);
      } catch {
        // ignore
      }
      const decision = decide(parsed.messages ?? [], parsed.tools ?? []);
      if (req.url.endsWith('/api/chat')) sendOllama(res, decision);
      else sendSse(res, decision);
    });
    return;
  }
  res.statusCode = 404;
  res.setHeader('Content-Type', 'application/json');
  res.end('{}');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Mock provider escuchando en http://127.0.0.1:${PORT}`);
  console.log(`  OpenAI-compatible base URL: http://127.0.0.1:${PORT}/v1`);
  console.log(`  Ollama base URL:            http://127.0.0.1:${PORT}`);
});
