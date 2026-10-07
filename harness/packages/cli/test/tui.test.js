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

test('parseKeys handles editing and navigation keys', () => {
  assert.deepEqual(parseKeys('\x1b[C'), [{ type: 'right' }]);
  assert.deepEqual(parseKeys('\x1b[D'), [{ type: 'left' }]);
  assert.deepEqual(parseKeys('\x1b[H'), [{ type: 'home' }]);
  assert.deepEqual(parseKeys('\x1b[F'), [{ type: 'end' }]);
  assert.deepEqual(parseKeys('\x1b[3~'), [{ type: 'delete' }]);
  assert.deepEqual(parseKeys('\x1b[5~'), [{ type: 'pageup' }]);
  assert.deepEqual(parseKeys('\x1b[6~'), [{ type: 'pagedown' }]);
  assert.deepEqual(parseKeys('\x01'), [{ type: 'home' }]);
  assert.deepEqual(parseKeys('\x05'), [{ type: 'end' }]);
});

test('parseKeys maps Ctrl+. (Plan/Build) from kitty and xterm sequences', () => {
  assert.deepEqual(parseKeys('\x1b[46;5u'), [{ type: 'toggle-mode' }]);
  assert.deepEqual(parseKeys('\x1b[27;5;46~'), [{ type: 'toggle-mode' }]);
});

test('parseKeys reads bracketed paste as a single action', () => {
  assert.deepEqual(parseKeys('\x1b[200~hola mundo\x1b[201~'), [{ type: 'paste', value: 'hola mundo' }]);
  assert.deepEqual(parseKeys('\x1b[200~a\nb\x1b[201~'), [{ type: 'paste', value: 'a\nb' }]);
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

test('render places the cursor at inputCursor', () => {
  const state = {
    header: { provider: 'p', model: 'm', cwd: '/x' },
    messages: [],
    input: 'abc',
    inputCursor: 1,
    streaming: false,
    pendingAsk: null,
  };
  const { frame, cursor } = render(state, { cols: 80, rows: 20 });
  assert.match(frame, /a▋bc/);
  assert.equal(cursor.col, 6);
});

test('render shows a side-by-side diff for write/edit', () => {
  const state = {
    header: { provider: 'p', model: 'm', cwd: '/x' },
    messages: [
      {
        role: 'assistant',
        text: '',
        tools: [
          {
            name: 'edit',
            args: '{"path":"a.js"}',
            path: 'a.js',
            diff: [
              { type: 'ctx', left: { no: 1, text: 'const a = 1;' }, right: { no: 1, text: 'const a = 1;' } },
              { type: 'mod', left: { no: 2, text: 'const b = 2;' }, right: { no: 2, text: 'const b = 3;' } },
            ],
          },
        ],
      },
    ],
    input: '',
    streaming: false,
    pendingAsk: null,
  };
  const { frame } = render(state, { cols: 80, rows: 20 });
  assert.match(frame, /Edit a\.js/);
  assert.match(frame, /const b = 2;/);
  assert.match(frame, /const b = 3;/);
});

test('render scrolls the viewport', () => {
  const messages = Array.from({ length: 40 }, (_, i) => ({ role: 'assistant', text: `linea ${i}`, tools: [] }));
  const base = { header: { provider: 'p', model: 'm', cwd: '/x' }, input: '', streaming: false, pendingAsk: null };
  const bottom = render({ ...base, messages, scroll: 0 }, { cols: 40, rows: 12 }).frame;
  const up = render({ ...base, messages, scroll: 20 }, { cols: 40, rows: 12 }).frame;
  assert.match(bottom, /linea 39/);
  assert.doesNotMatch(up, /linea 39/);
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
