import {
  getExpectedLatestUsEquityMarketDate,
  isUsEquityMarketDate,
} from '../utils/us-market-calendar.js';

const BARCHART_QUOTE_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const QUOTE_RENDER_TIMEOUT_MS = 30_000;

function getIsoDateInTimeZone(now, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(now)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value])
  );

  return `${parts.year}-${parts.month}-${parts.day}`;
}

function parsePriceFromLines(lines, startIndex, endIndex) {
  for (let index = startIndex; index < endIndex; index += 1) {
    const line = lines[index];
    const inlineMatch = line.match(/\bLast Price\b\s*[:|]?\s*([0-9][0-9,]*(?:\.\d+)?)/i);

    if (inlineMatch) {
      return inlineMatch[1];
    }

    if (/^Last Price$/i.test(line)) {
      const nextLine = lines[index + 1] ?? '';
      if (/^[0-9][0-9,]*(?:\.\d+)?$/.test(nextLine)) {
        return nextLine;
      }
    }
  }

  return null;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getBarchartSnapshotDecision({
  now = new Date(),
  configuredDate = null,
} = {}) {
  const timeZone = 'America/New_York';
  const expectedDate = getExpectedLatestUsEquityMarketDate({
    now,
    timeZone,
    closeHour: 17,
    closeMinute: 30,
  });
  const currentNyDate = getIsoDateInTimeZone(now, timeZone);

  if (configuredDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(configuredDate) || !isUsEquityMarketDate(configuredDate)) {
      throw new Error(`BARCHART_BREADTH_DATE must be a US equity market date: ${configuredDate}`);
    }
  }

  if (expectedDate !== currentNyDate) {
    return {
      snapshotDate: expectedDate,
      shouldFetch: false,
      reason: 'market_close_not_reached',
    };
  }

  if (configuredDate && configuredDate !== expectedDate) {
    throw new Error(
      `BARCHART_BREADTH_DATE must equal the latest completed US equity market date ${expectedDate}; a live quote cannot be backdated to ${configuredDate}.`
    );
  }

  return {
    snapshotDate: expectedDate,
    shouldFetch: true,
    reason: 'market_close_reached',
  };
}

export function parseBarchartBreadthPage({
  seriesKey,
  symbol,
  sourceUrl,
  snapshotDate,
  pageText,
}) {
  const lines = String(pageText ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const symbolIndex = lines.findIndex((line) => line.toUpperCase().includes(symbol.toUpperCase()));

  if (symbolIndex < 0) {
    throw new Error(`Could not find requested Barchart symbol ${symbol} for ${seriesKey}`);
  }

  const keyTurningPointsIndex = lines.findIndex(
    (line, index) => index > symbolIndex && /^Key Turning Points$/i.test(line)
  );
  const searchEnd = keyTurningPointsIndex >= 0
    ? keyTurningPointsIndex
    : Math.min(lines.length, symbolIndex + 21);
  const lastPriceRaw = parsePriceFromLines(lines, symbolIndex + 1, searchEnd);
  const value = lastPriceRaw === null
    ? null
    : Number(String(lastPriceRaw).replace(/,/g, ''));

  if (!Number.isFinite(value)) {
    throw new Error(`Could not parse Barchart quote-header Last Price for ${seriesKey}`);
  }

  if (value < 0 || value > 100) {
    throw new Error(`Barchart breadth value for ${seriesKey} is outside the expected 0-100 range: ${value}`);
  }

  const escapedSymbol = escapeRegex(symbol);
  const parsedName = lines[symbolIndex]
    .replace(new RegExp(`\\s*\\(${escapedSymbol}\\)\\s*`, 'i'), '')
    .trim();

  return {
    date: snapshotDate,
    series_key: seriesKey,
    symbol,
    name: parsedName || seriesKey,
    value,
    source: 'barchart',
    source_url: sourceUrl,
  };
}

export async function fetchBarchartBreadthSeries({
  seriesKey,
  symbol,
  sourceUrl,
  snapshotDate,
  browser,
}) {
  if (!browser || typeof browser.newPage !== 'function') {
    throw new Error('A Playwright browser instance is required to fetch Barchart breadth');
  }

  const page = await browser.newPage({
    userAgent: BARCHART_QUOTE_USER_AGENT,
    viewport: { width: 1440, height: 1000 },
    locale: 'en-US',
    timezoneId: 'America/New_York',
  });
  let response = null;

  try {
    response = await page.goto(sourceUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    });

    if (response && !response.ok()) {
      throw new Error(`HTTP ${response.status()}`);
    }

    await page.waitForFunction((requestedSymbol) => {
      const lines = (document.body?.innerText ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const symbolIndex = lines.findIndex((line) => line.toUpperCase().includes(requestedSymbol.toUpperCase()));

      if (symbolIndex < 0) {
        return false;
      }

      const keyTurningPointsIndex = lines.findIndex(
        (line, index) => index > symbolIndex && /^Key Turning Points$/i.test(line)
      );
      const endIndex = keyTurningPointsIndex >= 0
        ? keyTurningPointsIndex
        : Math.min(lines.length, symbolIndex + 21);

      for (let index = symbolIndex + 1; index < endIndex; index += 1) {
        const line = lines[index];
        if (/\bLast Price\b\s*[:|]?\s*[0-9][0-9,]*(?:\.[0-9]+)?/i.test(line)) {
          return true;
        }
        if (/^Last Price$/i.test(line) && /^[0-9][0-9,]*(?:\.[0-9]+)?$/.test(lines[index + 1] ?? '')) {
          return true;
        }
      }

      return false;
    }, symbol, { timeout: QUOTE_RENDER_TIMEOUT_MS });

    const pageText = await page.locator('body').innerText();

    return parseBarchartBreadthPage({
      seriesKey,
      symbol,
      sourceUrl,
      snapshotDate,
      pageText,
    });
  } catch (error) {
    let pageTitle = '';
    let bodyText = '';

    try {
      pageTitle = await page.title();
    } catch {
      // Keep the original navigation/render error.
    }

    try {
      bodyText = await page.locator('body').innerText({ timeout: 2_000 });
    } catch {
      // The response may not contain a readable document body.
    }

    const status = response?.status?.() ?? 'unknown';
    const excerpt = bodyText.replace(/\s+/g, ' ').slice(0, 500);
    throw new Error(
      `Barchart fetch failed for ${seriesKey} (HTTP ${status}, title="${pageTitle}"): ${error.message}${excerpt ? `. Page excerpt: ${excerpt}` : ''}`
    );
  } finally {
    await page.close().catch(() => {});
  }
}
