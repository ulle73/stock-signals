import { withYahooRetry } from '../utils/yahoo-retry.js';

function toIsoDateFromUnixSeconds(seconds) {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

function toIsoTimestampFromUnixSeconds(seconds) {
  return new Date(seconds * 1000).toISOString();
}

export function buildYahooChartUrl(yahooTicker, request = { range: '400d' }) {
  const encodedTicker = encodeURIComponent(yahooTicker);
  const params = new URLSearchParams();

  if (request.period1 && request.period2) {
    params.set('period1', String(request.period1));
    params.set('period2', String(request.period2));
  } else {
    params.set('range', request.range || '400d');
  }

  params.set('interval', request.interval || '1d');

  return `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?${params.toString()}`;
}

export class YahooRateLimitError extends Error {
  constructor(yahooTicker, retryAfter = null) {
    super(`Yahoo fetch failed for ${yahooTicker}: 429 Too Many Requests`);
    this.name = 'YahooRateLimitError';
    this.code = 'YAHOO_RATE_LIMIT';
    this.status = 429;
    this.ticker = yahooTicker;
    this.retryAfter = retryAfter;
  }
}

export function parseYahooDailyChartPayload(yahooTicker, payload) {
  const result = payload?.chart?.result?.[0];
  const error = payload?.chart?.error;

  if (error) {
    throw new Error(`Yahoo returned error for ${yahooTicker}: ${error.description || JSON.stringify(error)}`);
  }

  if (!result?.timestamp?.length) {
    throw new Error(`Yahoo returned no timestamps for ${yahooTicker}`);
  }

  const quote = result.indicators?.quote?.[0];
  const adjClose = result.indicators?.adjclose?.[0]?.adjclose || [];

  if (!quote) {
    throw new Error(`Yahoo returned no quote data for ${yahooTicker}`);
  }

  return result.timestamp.map((timestamp, index) => ({
    date: toIsoDateFromUnixSeconds(timestamp),
    open: quote.open?.[index] ?? null,
    high: quote.high?.[index] ?? null,
    low: quote.low?.[index] ?? null,
    close: quote.close?.[index] ?? null,
    adj_close: adjClose[index] ?? null,
    volume: quote.volume?.[index] ?? null,
  })).filter((row) => row.close !== null);
}

export function parseYahooIntradayChartPayload(yahooTicker, payload) {
  const result = payload?.chart?.result?.[0];
  const error = payload?.chart?.error;

  if (error) {
    throw new Error(`Yahoo returned error for ${yahooTicker}: ${error.description || JSON.stringify(error)}`);
  }

  if (!result?.timestamp?.length) {
    throw new Error(`Yahoo returned no timestamps for ${yahooTicker}`);
  }

  const quote = result.indicators?.quote?.[0];
  const adjClose = result.indicators?.adjclose?.[0]?.adjclose || [];

  if (!quote) {
    throw new Error(`Yahoo returned no quote data for ${yahooTicker}`);
  }

  return result.timestamp.map((timestamp, index) => ({
    candle_at: toIsoTimestampFromUnixSeconds(timestamp),
    session_date: toIsoDateFromUnixSeconds(timestamp),
    open: quote.open?.[index] ?? null,
    high: quote.high?.[index] ?? null,
    low: quote.low?.[index] ?? null,
    close: quote.close?.[index] ?? null,
    adj_close: adjClose[index] ?? null,
    volume: quote.volume?.[index] ?? null,
  })).filter((row) => row.close !== null);
}

async function fetchYahooChartPayload(yahooTicker, request, operationLabel = 'fetch') {
  const url = buildYahooChartUrl(yahooTicker, request);

  return withYahooRetry(async () => {
    const response = await fetch(url, {
      headers: {
        'user-agent': 'stock-signals-data-foundation/0.1',
      },
    });

    if (!response.ok) {
      const retryAfter = response.headers.get('retry-after');
      if (response.status === 429) {
        throw new YahooRateLimitError(yahooTicker, retryAfter);
      }

      const error = new Error(
        `Yahoo ${operationLabel} failed for ${yahooTicker}: ${response.status} ${response.statusText}`
      );
      error.status = response.status;
      error.retryAfter = retryAfter;
      throw error;
    }

    return response.json();
  });
}

export async function fetchYahooDailyCandles(yahooTicker, request = { range: '400d' }) {
  const payload = await fetchYahooChartPayload(yahooTicker, request);
  return parseYahooDailyChartPayload(yahooTicker, payload);
}

export async function fetchYahooIntradayCandles(
  yahooTicker,
  request = { range: '2mo', interval: '60m' }
) {
  const payload = await fetchYahooChartPayload(
    yahooTicker,
    {
      ...request,
      interval: request.interval || '60m',
    },
    'intraday fetch'
  );

  return parseYahooIntradayChartPayload(yahooTicker, payload);
}
