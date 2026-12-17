import test from 'node:test';
import assert from 'node:assert/strict';
import { isRetryableYahooError, parseRetryAfterMs, withYahooRetry } from '../lib/utils/yahoo-retry.js';

test('Yahoo retry policy retries rate limits and transient server errors', () => {
  for (const status of [429, 500, 502, 503, 504]) {
    assert.equal(isRetryableYahooError({ status }), true, String(status));
    assert.equal(isRetryableYahooError(new Error(`Yahoo request failed: ${status} temporary error`)), true, String(status));
  }
});

test('Yahoo retry policy does not retry permanent client errors or unrelated errors', () => {
  for (const status of [400, 401, 403, 404, 422]) {
    assert.equal(isRetryableYahooError({ status }), false, String(status));
    assert.equal(isRetryableYahooError(new Error(`Yahoo request failed: ${status} error`)), false, String(status));
  }
  assert.equal(isRetryableYahooError(new Error('Yahoo returned no timestamps')), false);
  assert.equal(isRetryableYahooError(null), false);
});

test('parseRetryAfterMs supports seconds and HTTP dates', () => {
  assert.equal(parseRetryAfterMs('3', 0), 3000);
  assert.equal(parseRetryAfterMs('Thu, 01 Jan 1970 00:00:05 GMT', 1000), 4000);
  assert.equal(parseRetryAfterMs('invalid', 0), null);
});

test('withYahooRetry respects Retry-After and retries transient failures', async () => {
  let attempts = 0;
  const delays = [];
  const result = await withYahooRetry(async () => {
    attempts += 1;
    if (attempts < 3) {
      const error = new Error('rate limited');
      error.status = 429;
      error.retryAfter = '2';
      throw error;
    }
    return 'ok';
  }, {
    maxAttempts: 4,
    baseDelayMs: 100,
    sleep: async (milliseconds) => delays.push(milliseconds),
    random: () => 0,
    now: () => 0,
  });

  assert.equal(result, 'ok');
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [2000, 2000]);
});

test('withYahooRetry uses exponential backoff and never retries permanent errors', async () => {
  let attempts = 0;
  const delays = [];
  const result = await withYahooRetry(async () => {
    attempts += 1;
    if (attempts < 3) {
      const error = new Error('temporary upstream failure');
      error.status = 503;
      throw error;
    }
    return 'recovered';
  }, {
    maxAttempts: 3,
    baseDelayMs: 100,
    sleep: async (milliseconds) => delays.push(milliseconds),
    random: () => 0,
  });

  assert.equal(result, 'recovered');
  assert.deepEqual(delays, [100, 200]);

  let permanentAttempts = 0;
  await assert.rejects(
    withYahooRetry(async () => {
      permanentAttempts += 1;
      const error = new Error('not found');
      error.status = 404;
      throw error;
    }, { sleep: async () => {} }),
    /not found/
  );
  assert.equal(permanentAttempts, 1);
});

test('withYahooRetry fails closed when Retry-After exceeds the configured maximum', async () => {
  let attempts = 0;
  await assert.rejects(
    withYahooRetry(async () => {
      attempts += 1;
      const error = new Error('rate limited');
      error.status = 429;
      error.retryAfter = '600';
      throw error;
    }, {
      maxAttempts: 4,
      maxRetryAfterMs: 1000,
      sleep: async () => {},
      now: () => 0,
    }),
    /rate limited/
  );
  assert.equal(attempts, 1);
});
