import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readOpenAISSE, readNDJSON, providerErrorMessage } from '../src/providers/stream.js';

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

test('readOpenAISSE separa el pensamiento en línea (<think>) del contenido', async () => {
  const sse = [
    'data: {"choices":[{"delta":{"content":"<thi"}}]}',
    'data: {"choices":[{"delta":{"content":"nk>pienso"}}]}',
    'data: {"choices":[{"delta":{"content":" mucho</thi"}}]}',
    'data: {"choices":[{"delta":{"content":"nk>Hola"}}]}',
    'data: [DONE]',
    '',
  ].join('\n');

  const events = [];
  const res = await readOpenAISSE(new Response(sse), { onEvent: (event) => events.push(event) });
  assert.equal(res.reasoning, 'pienso mucho');
  assert.equal(res.content, 'Hola');
  assert.ok(events.some((event) => event.type === 'reasoning' && event.full.includes('pienso')));
  assert.ok(events.some((event) => event.type === 'text' && event.full === 'Hola'));
});

test('readOpenAISSE parsea reasoning_content (DeepSeek/MiniMax)', async () => {
  const sse = [
    'data: {"choices":[{"delta":{"reasoning_content":"pienso "}}]}',
    'data: {"choices":[{"delta":{"reasoning_content":"esto"}}]}',
    'data: {"choices":[{"delta":{"content":"Hola"}}]}',
    'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}',
    'data: [DONE]',
    '',
  ].join('\n');

  const res = await readOpenAISSE(new Response(sse));
  assert.equal(res.reasoning, 'pienso esto');
  assert.equal(res.content, 'Hola');
  assert.deepEqual(res.usage, { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 });
});

test('readOpenAISSE no toca el contenido sin etiquetas <think>', async () => {
  const sse = [
    'data: {"choices":[{"delta":{"content":"<p>hola</p>"}}]}',
    'data: {"choices":[{"delta":{"content":" mundo"}}]}',
    'data: [DONE]',
    '',
  ].join('\n');
  const res = await readOpenAISSE(new Response(sse));
  assert.equal(res.content, '<p>hola</p> mundo');
  assert.equal(res.reasoning, '');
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
  await assert.rejects(readOpenAISSE(new Response('data: [DONE]\n')), /vac/);
});

test('readOpenAISSE surfaces mid-stream error payloads', async () => {
  const sse = ['data: {"error":{"message":"rate limit"}}', 'data: [DONE]', ''].join('\n');
  await assert.rejects(readOpenAISSE(new Response(sse)), /rate limit/);
});

test('readOpenAISSE extracts nested error shapes', async () => {
  const sse = ['data: {"error":{"data":{"message":"deep cause"}}}', ''].join('\n');
  await assert.rejects(readOpenAISSE(new Response(sse)), /deep cause/);
});

test('readNDJSON surfaces object error payloads', async () => {
  const ndjson = ['{"error":{"message":"modelo caído"}}', ''].join('\n');
  await assert.rejects(readNDJSON(new Response(ndjson)), /modelo ca/);
});

test('providerErrorMessage tolerates strings and odd shapes', () => {
  assert.equal(providerErrorMessage('plano'), 'plano');
  assert.equal(providerErrorMessage({ error: 'suelto' }), 'suelto');
  assert.equal(providerErrorMessage({ error: { message: 'msg' } }), 'msg');
  assert.equal(providerErrorMessage({ error: { data: { message: 'd' } } }), 'd');
  assert.equal(providerErrorMessage({ message: 'fallback' }), 'fallback');
  assert.equal(providerErrorMessage({}), 'error');
});

test('readOpenAISSE captures usage from the stream', async () => {
  const sse = [
    'data: {"choices":[{"delta":{"content":"hola"}}]}',
    'data: {"usage":{"prompt_tokens":12,"completion_tokens":4,"total_tokens":16}}',
    'data: [DONE]',
    '',
  ].join('\n');
  const res = await readOpenAISSE(new Response(sse));
  assert.deepEqual(res.usage, { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 });
});

test('readNDJSON captures Ollama eval counts as usage', async () => {
  const ndjson = [
    '{"message":{"content":"hola"},"done":false}',
    '{"done":true,"prompt_eval_count":7,"eval_count":3}',
    '',
  ].join('\n');
  const res = await readNDJSON(new Response(ndjson));
  assert.deepEqual(res.usage, { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 });
});

test('usage is null when the provider does not report it', async () => {
  const sse = ['data: {"choices":[{"delta":{"content":"hola"}}]}', 'data: [DONE]', ''].join('\n');
  const res = await readOpenAISSE(new Response(sse));
  assert.equal(res.usage, null);
});

test('readOpenAISSE corta el stream cuando la señal aborta', async () => {
  const encoder = new TextEncoder();
  // Un body que emite un frame y nunca cierra: el unico corte posible es abort.
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"hola"}}]}\n\n'));
    },
  });
  const ac = new AbortController();
  const promise = readOpenAISSE(new Response(stream), { signal: ac.signal });
  setTimeout(() => ac.abort(), 10);
  await assert.rejects(promise, (error) => error.name === 'AbortError');
});

test('readOpenAISSE con la señal ya abortada no lee nada', async () => {
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(readOpenAISSE(new Response('data: [DONE]\n'), { signal: ac.signal }), (error) => error.name === 'AbortError');
});
