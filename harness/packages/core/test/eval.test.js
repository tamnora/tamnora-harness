import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { normalizeExpect, createTaskWorkspace } from '../src/eval/task.js';
import { runScorers, validateSchema } from '../src/eval/scorers.js';
import { runDataset, extractToolCalls } from '../src/eval/runner.js';

test('normalizeExpect accepts strings, objects and arrays', () => {
  assert.deepEqual(normalizeExpect('hola'), [{ type: 'contains', value: 'hola' }]);
  assert.deepEqual(normalizeExpect({ equals: 'x' }), [{ type: 'exact', value: 'x' }]);
  assert.deepEqual(normalizeExpect([{ regex: 'a+' }, 'b']), [
    { type: 'regex', pattern: 'a+' },
    { type: 'contains', value: 'b' },
  ]);
  assert.deepEqual(normalizeExpect(undefined), []);
});

test('validateSchema checks types, required and properties', () => {
  const schema = {
    type: 'object',
    required: ['name'],
    properties: { name: { type: 'string' }, age: { type: 'integer' } },
  };
  assert.equal(validateSchema({ name: 'a', age: 3 }, schema).valid, true);
  assert.equal(validateSchema({ age: 3 }, schema).valid, false);
  assert.equal(validateSchema({ name: 'a', age: 'x' }, schema).valid, false);
});

test('runScorers evaluates text, tool and file scorers', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-score-'));
  await writeFile(path.join(dir, 'out.txt'), 'contenido hola');

  const task = {
    expect: [
      { type: 'contains', value: '4' },
      { type: 'regex', pattern: '\\d+' },
      { type: 'toolCalled', name: 'write', argsContains: 'out.txt' },
      { type: 'fileExists', path: 'out.txt' },
      { type: 'fileContains', path: 'out.txt', value: 'hola' },
      { type: 'jsonSchema', schema: { type: 'object', required: ['ok'] } },
    ],
  };

  const scoring = await runScorers(task, {
    output: 'El resultado es 4: {"ok": true}',
    toolCalls: [{ name: 'write', args: { path: 'out.txt' } }],
    workspaceDir: dir,
  });

  assert.equal(scoring.passed, true);
  assert.equal(scoring.score, 1);
  assert.equal(scoring.details.length, 6);
});

test('runScorers fails when a criterion is not met', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tamnora-score-'));
  const scoring = await runScorers(
    { expect: { contains: 'gato' } },
    { output: 'perro', workspaceDir: dir }
  );
  assert.equal(scoring.passed, false);
  assert.equal(scoring.details[0].detail.includes('no contiene'), true);
});

test('createTaskWorkspace copies the fixture', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tamnora-fixture-'));
  await mkdir(path.join(root, 'fixtures', 't1'), { recursive: true });
  await writeFile(path.join(root, 'fixtures', 't1', 'seed.txt'), 'seed');
  const ws = await createTaskWorkspace({ fixture: 'fixtures/t1' }, { rootDir: root });
  const { readFile } = await import('node:fs/promises');
  assert.equal(await readFile(path.join(ws.dir, 'seed.txt'), 'utf8'), 'seed');
  await ws.cleanup();
});

test('extractToolCalls parses tool calls from messages', () => {
  const calls = extractToolCalls([
    { role: 'assistant', tool_calls: [{ function: { name: 'write', arguments: '{"a":1}' } }] },
    { role: 'tool', content: 'ok' },
  ]);
  assert.deepEqual(calls, [{ name: 'write', args: { a: 1 } }]);
});

test('runDataset scores a task end-to-end (mock Ollama server)', async () => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const parsed = JSON.parse(body);
      const hasTool = parsed.messages.some((m) => m.role === 'tool');
      res.setHeader('Content-Type', 'application/x-ndjson');
      if (!hasTool) {
        res.write(
          `${JSON.stringify({
            message: {
              content: '',
              tool_calls: [{ function: { name: 'write', arguments: { path: 'x.txt', content: 'hi' } } }],
            },
            done: false,
          })}\n`
        );
      } else {
        res.write(`${JSON.stringify({ message: { content: 'listo' }, done: false })}\n`);
      }
      res.write(`${JSON.stringify({ done: true })}\n`);
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();

  try {
    const results = await runDataset({
      tasks: [
        {
          id: 't1',
          input: 'creá x.txt',
          expect: [
            { type: 'toolCalled', name: 'write' },
            { type: 'fileContains', path: 'x.txt', value: 'hi' },
            { type: 'contains', value: 'listo' },
          ],
        },
      ],
      models: ['mock'],
      providerId: 'ollama',
      baseUrl: `http://127.0.0.1:${port}`,
      systemPrompt: 'test',
      enabledTools: ['write'],
      yes: true,
      concurrency: 1,
      rootDir: process.cwd(),
    });

    assert.equal(results.length, 1);
    assert.equal(results[0].passed, true);
    assert.equal(results[0].error, null);
    assert.equal(results[0].trace.scorers.length, 3);
  } finally {
    server.close();
  }
});
