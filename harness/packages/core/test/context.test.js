import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateTokens, trimContext } from '../src/index.js';

test('estimateTokens approximates by characters', () => {
  const messages = [{ role: 'user', content: 'x'.repeat(400) }];
  assert.equal(estimateTokens(messages), 100);
});

test('trimContext is a no-op under budget', () => {
  const messages = [{ role: 'user', content: 'hola' }];
  const result = trimContext(messages, { maxTokens: 1000 });
  assert.equal(result.messages, messages);
  assert.equal(result.trimmed, 0);
  assert.equal(result.dropped, 0);
});

test('trimContext shrinks old tool results first', () => {
  const messages = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'hola' },
    { role: 'assistant', content: null, tool_calls: [{ id: '1', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: '1', name: 'read', content: 'y'.repeat(20000) },
    { role: 'user', content: 'ultima' },
  ];
  const result = trimContext(messages, { maxTokens: 500, keepLast: 1 });
  assert.ok(result.trimmed >= 1);
  assert.ok(estimateTokens(result.messages) < estimateTokens(messages));
  // el historial original no se muta
  assert.equal(messages[3].content.length, 20000);
});

test('trimContext drops oldest groups but keeps the system and the tail', () => {
  const messages = [{ role: 'system', content: 's' }];
  for (let i = 0; i < 20; i++) {
    messages.push({ role: 'user', content: `u${i} ${'a'.repeat(400)}` });
    messages.push({ role: 'assistant', content: `a${i} ${'b'.repeat(400)}` });
  }
  const result = trimContext(messages, { maxTokens: 300, keepLast: 4 });
  assert.ok(result.dropped > 0);
  assert.equal(result.messages[0].content, 's');
  assert.ok(result.messages.length <= messages.length);
  assert.ok(result.messages.length > 4);
});

test('trimContext protege los system iniciales (modo y resumen)', () => {
  const messages = [
    { role: 'system', content: 'base' },
    { role: 'system', content: 'Modo plan: solo lectura' },
    { role: 'system', content: 'Resumen de la conversación anterior:\nviejo' },
    { role: 'user', content: 'u '.repeat(3000) },
    { role: 'assistant', content: 'a '.repeat(3000) },
  ];
  const result = trimContext(messages, { maxTokens: 200, keepLast: 1 });
  assert.equal(result.messages[0].content, 'base');
  assert.equal(result.messages[1].content, 'Modo plan: solo lectura');
  assert.match(result.messages[2].content, /Resumen de la conversación anterior/);
});
