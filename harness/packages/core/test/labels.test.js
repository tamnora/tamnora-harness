import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeToolCall, previewToolResult } from '../src/index.js';

test('summarizeToolCall describe las tools de exploracion', () => {
  assert.equal(summarizeToolCall('read', { path: 'src/app.js' }), 'src/app.js');
  assert.equal(summarizeToolCall('read', { path: 'src/app.js', offset: 10, limit: 5 }), 'src/app.js:10-14');
  assert.equal(summarizeToolCall('list', {}), '.');
  assert.equal(summarizeToolCall('glob', { pattern: 'src/**/*.js' }), '"src/**/*.js"');
  assert.equal(summarizeToolCall('grep', { pattern: 'foo', include: '*.js' }), '"foo" *.js');
});

test('summarizeToolCall describe acciones y comandos', () => {
  assert.equal(summarizeToolCall('bash', { command: 'npm test\n--watch' }), 'npm test --watch');
  assert.equal(summarizeToolCall('write', { path: 'a/b.txt' }), 'a/b.txt');
  assert.equal(summarizeToolCall('git_commit', { message: 'feat: algo' }), 'feat: algo');
  assert.equal(summarizeToolCall('mcp_call', { tool: 'mcp__postgres__query' }), 'mcp__postgres__query');
});

test('summarizeToolCall tolera args invalidos y recorta', () => {
  assert.equal(summarizeToolCall('read', null), '.');
  assert.equal(summarizeToolCall('desconocida', { a: 1 }), '');
  assert.ok(summarizeToolCall('bash', { command: 'x'.repeat(500) }).length <= 90);
});

test('previewToolResult recorta por lineas y marca truncado', () => {
  const short = previewToolResult('read', 'uno\ndos\ntres');
  assert.equal(short.preview, 'uno\ndos\ntres');
  assert.equal(short.truncated, false);
  assert.equal(short.totalLines, 3);

  const long = previewToolResult('read', Array.from({ length: 100 }, (_, i) => `linea ${i}`).join('\n'));
  assert.equal(long.truncated, true);
  assert.equal(long.preview.split('\n').length, 24);
});
