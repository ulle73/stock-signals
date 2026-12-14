import test from 'node:test';
import assert from 'node:assert/strict';
import { isRetryableYahooError } from '../lib/utils/yahoo-retry.js';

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
