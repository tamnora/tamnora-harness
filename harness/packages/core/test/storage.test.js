import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/storage/sqlite.js';

test('Store persists sessions, messages and runs', () => {
  const store = new Store(':memory:');

  const sessionId = store.createSession({ title: 'test', provider: 'openrouter', model: 'm' });
  assert.ok(store.getSession(sessionId));

  store.addMessages(sessionId, [
    { role: 'user', content: 'hola' },
    { role: 'assistant', content: 'qué tal' },
    {
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'c1', function: { name: 'x', arguments: '{}' } }],
    },
    { role: 'tool', tool_call_id: 'c1', name: 'x', content: 'ok' },
  ]);

  const messages = store.getMessages(sessionId);
  assert.equal(messages.length, 4);
  assert.equal(messages[0].content, 'hola');
  assert.equal(messages[2].tool_calls[0].function.name, 'x');
  assert.equal(messages[3].tool_call_id, 'c1');

  assert.equal(store.latestSession().id, sessionId);

  const runId = store.createRun({ dataset: 'd.jsonl', config: { models: ['m'] } });
  store.addRunResult({ runId, taskId: 't1', model: 'm', passed: true, output: 'ok' });
  store.finishRun(runId, { summary: { total: 1 } });

  const run = store.getRun(runId);
  assert.equal(run.status, 'done');
  assert.equal(run.summary.total, 1);
  const results = store.getRunResults(runId);
  assert.equal(results.length, 1);
  assert.equal(results[0].passed, 1);

  store.close();
});

test('Store upserts MCP servers', () => {
  const store = new Store(':memory:');
  store.saveMcpServer({ id: 'srv', name: 'Srv', url: 'http://localhost/mcp', enabled: true });
  store.saveMcpServer({ id: 'srv', name: 'Srv2', url: 'http://localhost/mcp', enabled: false });
  const servers = store.listMcpServers();
  assert.equal(servers.length, 1);
  assert.equal(servers[0].name, 'Srv2');
  assert.equal(servers[0].enabled, false);
  store.deleteMcpServer('srv');
  assert.equal(store.listMcpServers().length, 0);
  store.close();
});
