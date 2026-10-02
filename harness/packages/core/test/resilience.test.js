import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withRetry, isRetryableError, isAbortError } from '../src/index.js';

test('withRetry retries transient errors and then succeeds', async () => {
  let attempts = 0;
  const result = await withRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        const err = new Error('fetch failed');
        err.code = 'ECONNRESET';
        throw err;
      }
      return 'ok';
    },
    { retries: 3, baseDelayMs: 1, maxDelayMs: 2 }
  );
  assert.equal(result, 'ok');
  assert.equal(attempts, 3);
});

test('withRetry does not retry non-retryable errors', async () => {
  let attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts += 1;
        const err = new Error('bad request');
        err.status = 400;
        throw err;
      },
      { retries: 3, baseDelayMs: 1 }
    ),
    /bad request/
  );
  assert.equal(attempts, 1);
});

test('withRetry stops on abort', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    withRetry(async () => {
      throw new Error('network timeout');
    }, { retries: 3, baseDelayMs: 1, signal: controller.signal })
  );
});

test('isRetryableError classifies statuses and codes', () => {
  assert.equal(isRetryableError({ status: 429 }), true);
  assert.equal(isRetryableError({ status: 503 }), true);
  assert.equal(isRetryableError({ status: 401 }), false);
  assert.equal(isRetryableError({ code: 'ETIMEDOUT' }), true);
  assert.equal(isRetryableError({ message: 'No se pudo conectar', cause: { code: 'ECONNREFUSED' } }), true);
  assert.equal(isRetryableError({ name: 'AbortError' }), false);
});

test('isAbortError detects abort signals', () => {
  assert.equal(isAbortError({ name: 'AbortError' }), true);
  assert.equal(isAbortError(new Error('x')), false);
});
