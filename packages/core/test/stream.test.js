import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readOpenAISSE, readNDJSON } from '../src/providers/stream.js';

test('readOpenAISSE parses content, reasoning and tool calls', async () => {
  const sse = [
    'data: {"choices":[{"delta":{"reasoning":"pienso "}}]}',
    'data: {"choices":[{"delta":{"content":"Hola "}}]}',
    'data: {"choices":[{"delta":{"content":"mundo"}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"calc","arguments":"{\\"a\\""}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":":1}"}}]}}]}',
    'data: [DONE]',
    '',
  ].join('\n');

  const res = await readOpenAISSE(new Response(sse));
  assert.equal(res.content, 'Hola mundo');
  assert.equal(res.reasoning, 'pienso ');
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].function.name, 'calc');
  assert.equal(res.toolCalls[0].function.arguments, '{"a":1}');
});

test('readNDJSON parses Ollama messages and tool calls', async () => {
  const ndjson = [
    '{"message":{"content":"Hola "},"done":false}',
    '{"message":{"content":"mundo","tool_calls":[{"function":{"name":"echo","arguments":{"x":1}}}]},"done":false}',
    '{"done":true}',
    '',
  ].join('\n');

  const res = await readNDJSON(new Response(ndjson));
  assert.equal(res.content, 'Hola mundo');
  assert.equal(res.toolCalls.length, 1);
  assert.deepEqual(JSON.parse(res.toolCalls[0].function.arguments), { x: 1 });
});

test('empty responses throw', async () => {
  await assert.rejects(readOpenAISSE(new Response('data: [DONE]\n')), /vacía/);
});
