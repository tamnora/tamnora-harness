import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines } from '../src/index.js';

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
