import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runAgent, parseToolArguments } from '../src/agent/runAgent.js';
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
