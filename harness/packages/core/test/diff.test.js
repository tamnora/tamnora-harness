import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, diffRows } from '../src/index.js';

test('diffLines reports added and removed lines with context', () => {
  const diff = diffLines('a\nb\nc\n', 'a\nB\nc\n');
  assert.match(diff, /^- b$/m);
  assert.match(diff, /^\+ B$/m);
  assert.match(diff, /^ {2}a$/m);
});

test('diffLines returns empty when there are no changes', () => {
  assert.equal(diffLines('x\ny\n', 'x\ny\n'), '');
});

test('diffLines marks a new file as additions', () => {
  const diff = diffLines('', 'l1\nl2\n');
  assert.match(diff, /^\+ l1$/m);
  assert.match(diff, /^\+ l2$/m);
});

test('diffRows pairs a removed and an added line side by side', () => {
  const rows = diffRows('a\nb\nc\n', 'a\nB\nc\n');
  const mod = rows.find((r) => r.type === 'mod');
  assert.equal(mod.left.text, 'b');
  assert.equal(mod.left.no, 2);
  assert.equal(mod.right.text, 'B');
  assert.equal(mod.right.no, 2);
  assert.ok(rows.some((r) => r.type === 'ctx' && r.left.no === 1 && r.right.no === 1));
});

test('diffRows numbers additions for a new file', () => {
  const rows = diffRows('', 'l1\nl2\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].type, 'add');
  assert.equal(rows[0].left, null);
  assert.equal(rows[0].right.text, 'l1');
  assert.equal(rows[1].right.no, 2);
});

test('diffRows returns an empty list when there are no changes', () => {
  assert.deepEqual(diffRows('x\ny\n', 'x\ny\n'), []);
});
