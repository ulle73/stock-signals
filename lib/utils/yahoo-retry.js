const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);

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
