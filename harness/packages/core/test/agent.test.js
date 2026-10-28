import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runAgent, parseToolArguments, normalizeToolOutput } from '../src/agent/runAgent.js';
import { createTools } from '../src/tools/index.js';

test('agent executes tool calls then returns the final answer', async () => {
  const events = [];
  const provider = {
    id: 'mock',
    async streamChat(_config, { messages }) {
      const toolRounds = messages.filter((m) => m.role === 'tool').length;
      if (toolRounds === 0) {
        return {
          content: 'pensando',
          reasoning: '',
          toolCalls: [
            { id: 'c1', type: 'function', function: { name: 'calculate', arguments: '{"a":1}' } },
          ],
        };
      }
      return { content: 'listo', reasoning: '', toolCalls: [] };
    },
  };

  const result = await runAgent({
    provider,
    config: {},
    model: 'mock-model',
    messages: [
      { role: 'system', content: 's' },
      { role: 'user', content: 'u' },
    ],
    tools: [{ type: 'function', function: { name: 'calculate', parameters: {} } }],
    execute: async (name, args) => {
      assert.equal(name, 'calculate');
      assert.deepEqual(args, { a: 1 });
      return 'result';
    },
    onEvent: (e) => events.push(e.type),
  });

  assert.equal(result.content, 'listo');
  assert.equal(result.rounds, 2);
  assert.equal(result.stopReason, 'end_turn');
  assert.ok(events.includes('tool_call'));
  assert.ok(events.includes('tool_result'));
  assert.equal(result.messages.at(-2).role, 'tool');
  assert.equal(result.messages.at(-1).role, 'assistant');
  assert.equal(result.messages.at(-1).content, 'listo');
});

test('agent stops at maxRounds when the model keeps calling tools', async () => {
  const provider = {
    async streamChat() {
      return {
        content: '',
        reasoning: '',
        toolCalls: [{ id: 'x', type: 'function', function: { name: 'noop', arguments: '{}' } }],
      };
    },
  };
  const result = await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    execute: async () => 'ok',
    maxRounds: 3,
  });
  assert.equal(result.stopReason, 'max_rounds');
  assert.equal(result.rounds, 3);
});

test('parseToolArguments handles objects, malformed JSON and garbage', () => {
  assert.deepEqual(parseToolArguments({ function: { arguments: { a: 1 } } }), { a: 1 });
  assert.deepEqual(parseToolArguments({ function: { arguments: '{"b":2,}' } }), { b: 2 });
  assert.deepEqual(parseToolArguments({ function: { arguments: 'nope' } }), {});
});

test('agent writes a file through the local "write" tool', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-agent-'));
  const { definitions, execute } = createTools({ root, permissions: { write: 'allow' } });

  let round = 0;
  const provider = {
    async streamChat() {
      round++;
      if (round === 1) {
        return {
          content: '',
          reasoning: '',
          toolCalls: [
            {
              id: 'c1',
              type: 'function',
              function: {
                name: 'write',
                arguments: JSON.stringify({ path: 'out.txt', content: 'hola' }),
              },
            },
          ],
        };
      }
      return { content: 'listo', reasoning: '', toolCalls: [] };
    },
  };

  const result = await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'creá out.txt' }],
    tools: definitions,
    execute,
  });

  assert.equal(result.content, 'listo');
  assert.equal(await readFile(path.join(root, 'out.txt'), 'utf8'), 'hola');
});

test('stall watchdog warns once when the model emits nothing', async () => {
  const events = [];
  const provider = {
    async streamChat() {
      await new Promise((resolve) => setTimeout(resolve, 120));
      return { content: 'tarde', reasoning: '', toolCalls: [] };
    },
  };

  await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    onEvent: (e) => events.push(e),
    stallWarnMs: 30,
  });

  const stalls = events.filter((e) => e.type === 'stall');
  assert.equal(stalls.length, 1);
  assert.equal(stalls[0].seconds, 1);
});

test('stall watchdog stays quiet while the model streams', async () => {
  const events = [];
  const provider = {
    async streamChat(_config, { onEvent }) {
      for (let i = 0; i < 6; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        onEvent?.({ type: 'text', delta: 'a', full: 'a'.repeat(i + 1) });
      }
      return { content: 'aaaaaa', reasoning: '', toolCalls: [] };
    },
  };

  await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    onEvent: (e) => events.push(e),
    // Margen amplio a proposito: el watchdog compara contra Date.now(), asi que un
    // stallWarnMs pegado al intervalo de 20ms dispara por jitter del event loop.
    stallWarnMs: 100,
  });

  assert.equal(events.filter((e) => e.type === 'stall').length, 0);
});

test('stall watchdog is disabled with stallWarnMs 0', async () => {
  const events = [];
  const provider = {
    async streamChat() {
      await new Promise((resolve) => setTimeout(resolve, 80));
      return { content: 'ok', reasoning: '', toolCalls: [] };
    },
  };

  await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    onEvent: (e) => events.push(e),
    stallWarnMs: 0,
  });

  assert.equal(events.filter((e) => e.type === 'stall').length, 0);
});

test('agent aggregates usage and stamps tokens on assistant messages', async () => {
  let round = 0;
  const provider = {
    async streamChat() {
      round++;
      if (round === 1) {
        return {
          content: 'pensando',
          reasoning: '',
          toolCalls: [{ id: 'c1', type: 'function', function: { name: 'noop', arguments: '{}' } }],
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
        };
      }
      return {
        content: 'listo',
        reasoning: '',
        toolCalls: [],
        usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
      };
    },
  };

  const result = await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    execute: async () => 'ok',
  });

  assert.deepEqual(result.usage, {
    prompt_tokens: 30,
    completion_tokens: 7,
    total_tokens: 37,
    last_prompt_tokens: 20,
    last_completion_tokens: 5,
  });

  const assistants = result.messages.filter((m) => m.role === 'assistant');
  assert.equal(assistants[0].tokens_in, 10);
  assert.equal(assistants[0].tokens_out, 2);
  assert.equal(assistants[1].tokens_in, 20);
  assert.equal(assistants[1].tokens_out, 5);
});

test('agent sigue solo hasta end_turn sin tope de rondas', async () => {
  let round = 0;
  const provider = {
    async streamChat(_config, { tools }) {
      if (!tools || tools.length === 0) return { content: 'listo', reasoning: '', toolCalls: [] };
      round += 1;
      if (round <= 10) {
        return {
          content: '',
          reasoning: '',
          toolCalls: [{ id: `c${round}`, function: { name: 'step', arguments: JSON.stringify({ n: round }) } }],
        };
      }
      return { content: 'terminado', reasoning: '', toolCalls: [] };
    },
  };

  const result = await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    tools: [{ type: 'function', function: { name: 'step', parameters: {} } }],
    execute: async () => 'ok',
  });

  assert.equal(result.stopReason, 'end_turn');
  assert.equal(result.rounds, 11);
  assert.equal(result.content, 'terminado');
});

test('agent corta por no progreso y cierra con resumen sin tools', async () => {
  const provider = {
    async streamChat(_config, { tools }) {
      if (!tools || tools.length === 0) return { content: 'resumen final', reasoning: '', toolCalls: [] };
      return {
        content: '',
        reasoning: '',
        toolCalls: [{ id: 'x', function: { name: 'noop', arguments: '{}' } }],
      };
    },
  };
  let executions = 0;
  const result = await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    tools: [{ type: 'function', function: { name: 'noop', parameters: {} } }],
    execute: async () => {
      executions += 1;
      return 'ok';
    },
    repeatLimit: 2,
  });

  assert.equal(result.stopReason, 'no_progress');
  assert.equal(result.wrappedUp, true);
  assert.equal(result.content, 'resumen final');
  assert.equal(executions, 2);
});

test('agent respeta el presupuesto de tokens y cierra con resumen', async () => {
  let round = 0;
  const provider = {
    async streamChat(_config, { tools }) {
      if (!tools || tools.length === 0) {
        return { content: 'cierre', reasoning: '', toolCalls: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
      }
      round += 1;
      return {
        content: '',
        reasoning: '',
        toolCalls: [{ id: `c${round}`, function: { name: 'step', arguments: JSON.stringify({ n: round }) } }],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      };
    },
  };

  const result = await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    tools: [{ type: 'function', function: { name: 'step', parameters: {} } }],
    execute: async () => 'ok',
    maxTokens: 50,
  });

  assert.equal(result.stopReason, 'budget');
  assert.equal(result.content, 'cierre');
});

test('normalizeToolOutput acepta string y { content, meta }', () => {
  assert.deepEqual(normalizeToolOutput('hola'), { content: 'hola' });
  assert.deepEqual(normalizeToolOutput({ content: 'ok', meta: { a: 1 } }), { content: 'ok', meta: { a: 1 } });
  assert.deepEqual(normalizeToolOutput({ x: 1 }), { content: '{"x":1}' });
  assert.deepEqual(normalizeToolOutput(undefined), { content: '' });
});

test('tool_result propaga el meta del executor sin ensuciar el contenido', async () => {
  const events = [];
  const provider = {
    async streamChat(_config, { messages }) {
      if (messages.some((m) => m.role === 'tool')) return { content: 'listo', reasoning: '', toolCalls: [] };
      return { content: '', reasoning: '', toolCalls: [{ id: 'c1', function: { name: 'shot', arguments: '{}' } }] };
    },
  };
  await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    tools: [{ type: 'function', function: { name: 'shot', parameters: {} } }],
    execute: async () => ({ content: 'captura', meta: { screenshot: { name: 'a.png' } } }),
    onEvent: (e) => events.push(e),
  });
  const result = events.find((e) => e.type === 'tool_result');
  assert.equal(result.result, 'captura');
  assert.deepEqual(result.meta, { screenshot: { name: 'a.png' } });
});

test('runAgent propaga maxOutputTokens al proveedor', async () => {
  const seen = [];
  const provider = {
    async streamChat(_config, params) {
      seen.push(params.maxOutputTokens);
      return { content: 'ok', reasoning: '', toolCalls: [] };
    },
  };
  await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    maxOutputTokens: 1234,
  });
  assert.deepEqual(seen, [1234]);
});

test('runAgent propaga promptCaching al proveedor', async () => {
  const seen = [];
  const provider = {
    async streamChat(_config, params) {
      seen.push(params.promptCaching);
      return { content: 'ok', reasoning: '', toolCalls: [] };
    },
  };
  await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    promptCaching: true,
  });
  assert.deepEqual(seen, [true]);
});

test('runAgent emite el ciclo de vida (run.start/end, tool.before/after)', async () => {
  const life = [];
  const provider = {
    async streamChat(_config, { messages }) {
      if (messages.some((m) => m.role === 'tool')) return { content: 'listo', reasoning: '', toolCalls: [] };
      return { content: '', reasoning: '', toolCalls: [{ id: 'c1', function: { name: 'step', arguments: '{}' } }] };
    },
  };
  await runAgent({
    provider,
    config: {},
    model: 'm',
    messages: [{ role: 'user', content: 'x' }],
    tools: [{ type: 'function', function: { name: 'step', parameters: {} } }],
    execute: async () => 'ok',
    onLifecycle: (event) => life.push(event.type),
  });
  assert.deepEqual(life, ['run.start', 'tool.before', 'tool.after', 'run.end']);
});
