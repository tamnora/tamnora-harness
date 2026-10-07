import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { findBrowserPath } from '../src/browser/index.js';

test('findBrowserPath respeta TAMNORA_BROWSER cuando el archivo existe', () => {
  const self = fileURLToPath(import.meta.url);
  assert.ok(existsSync(self));
  const previous = process.env.TAMNORA_BROWSER;
  process.env.TAMNORA_BROWSER = self;
  try {
    assert.equal(findBrowserPath(), self);
  } finally {
    if (previous === undefined) delete process.env.TAMNORA_BROWSER;
    else process.env.TAMNORA_BROWSER = previous;
  }
});
