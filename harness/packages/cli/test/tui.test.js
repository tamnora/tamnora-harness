import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKeys } from '../src/tui/keys.js';
import { wrapText, render } from '../src/tui/layout.js';

test('parseKeys maps raw input to actions', () => {
  assert.deepEqual(parseKeys('a'), [{ type: 'char', value: 'a' }]);
  assert.deepEqual(parseKeys('\r'), [{ type: 'enter' }]);
  assert.deepEqual(parseKeys('\x7f'), [{ type: 'backspace' }]);
  assert.deepEqual(parseKeys('\x03'), [{ type: 'interrupt' }]);
  assert.deepEqual(parseKeys('\x0c'), [{ type: 'clear' }]);
  assert.deepEqual(parseKeys('\x1b[A'), [{ type: 'up' }]);
  assert.deepEqual(parseKeys('\x1b[B'), [{ type: 'down' }]);
  assert.deepEqual(parseKeys('ok!'), [
    { type: 'char', value: 'o' },
    { type: 'char', value: 'k' },
    { type: 'char', value: '!' },
  ]);
});

test('wrapText wraps paragraphs to the width', () => {
  assert.deepEqual(wrapText('hola mundo', 20), ['hola mundo']);
  assert.deepEqual(wrapText('uno dos tres cuatro', 7), ['uno dos', 'tres', 'cuatro']);
  assert.deepEqual(wrapText('a\nb', 10), ['a', 'b']);
});

test('render composes header, body and input', () => {
  const state = {
    header: { provider: 'ollama', model: 'llama', cwd: '/tmp/x' },
    messages: [
      { role: 'user', text: 'hola', tools: [] },
      { role: 'assistant', text: 'buenas', tools: [{ name: 'read', args: '{"path":"a"}', result: 'ok' }] },
    ],
    input: 'escribiendo',
    streaming: false,
    pendingAsk: null,
  };
  const { frame, cursor } = render(state, { cols: 80, rows: 24 });
  assert.match(frame, /tamnora/);
  assert.match(frame, /ollama\/llama/);
  assert.match(frame, /hola/);
  assert.match(frame, /buenas/);
  assert.match(frame, /read/);
  assert.match(frame, /escribiendo/);
  assert.ok(cursor.col > 1);
});

test('render shows the permission prompt while asking', () => {
  const state = {
    header: { provider: 'p', model: 'm', cwd: '/x' },
    messages: [],
    input: '',
    streaming: false,
    pendingAsk: { name: 'write', detail: 'out.txt' },
  };
  const { frame } = render(state, { cols: 80, rows: 20 });
  assert.match(frame, /permitir write/);
  assert.match(frame, /\[y\/N\]/);
});
