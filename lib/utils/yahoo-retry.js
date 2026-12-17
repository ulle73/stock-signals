const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);

const DEFAULT_MAX_ATTEMPTS = 4;
const DEFAULT_BASE_DELAY_MS = 1_000;
const DEFAULT_MAX_DELAY_MS = 30_000;
const DEFAULT_MAX_RETRY_AFTER_MS = 120_000;

export function isRetryableYahooError(error) {
  const explicitStatus = Number(error?.status);
  if (Number.isInteger(explicitStatus) && explicitStatus > 0) {
    return RETRYABLE_HTTP_STATUSES.has(explicitStatus);
  }

  const tokens = String(error?.message ?? '').split(' ');
  const statusToken = tokens.find((token) =>
    token.length === 3 && Number.isInteger(Number(token))
  );

  return statusToken ? RETRYABLE_HTTP_STATUSES.has(Number(statusToken)) : false;
}

export function parseRetryAfterMs(value, now = Date.now()) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return null;
  }

  const normalized = String(value).trim();
  const seconds = Number(normalized);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1_000;
  }

  const timestamp = Date.parse(normalized);
  if (!Number.isFinite(timestamp)) {
    return null;
  }

  return Math.max(0, timestamp - now);
}

function defaultSleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function withYahooRetry(operation, options = {}) {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? DEFAULT_MAX_RETRY_AFTER_MS;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;

  if (typeof operation !== 'function') {
    throw new TypeError('withYahooRetry requires an operation function.');
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('maxAttempts must be a positive integer.');
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      if (attempt >= maxAttempts || !isRetryableYahooError(error)) {
        throw error;
      }

      const retryAfterMs = parseRetryAfterMs(error?.retryAfter, now());
      if (retryAfterMs !== null && retryAfterMs > maxRetryAfterMs) {
        throw error;
      }

      const exponentialDelay = Math.min(maxDelayMs, baseDelayMs * (2 ** (attempt - 1)));
      const jitterRange = Math.min(exponentialDelay * 0.25, 1_000);
      const jitter = Math.floor(Math.max(0, Math.min(1, random())) * jitterRange);
      const delayMs = Math.max(exponentialDelay + jitter, retryAfterMs ?? 0);

      await sleep(delayMs);
    }
  }

  throw new Error('Yahoo retry loop ended unexpectedly.');
}
