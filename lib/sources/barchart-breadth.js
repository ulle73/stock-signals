// A snapshot is valid only when both the configured symbol and the source's
// trading-session date are explicit. Never stamp an undated latest quote as today.
function extractCurrentSymbolObjects(html) {
  const objects = [];
  const pattern = /"currentSymbol"\s*:\s*(\{)/gi;
  for (const match of html.matchAll(pattern)) {
    const start = match.index + match[0].length - 1;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < html.length; i++) {
      const char = html[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
      } else if (char === '"') inString = true;
      else if (char === '{') depth++;
      else if (char === '}' && --depth === 0) {
        try {
          objects.push(JSON.parse(html.slice(start, i + 1)));
        } catch {
          // A malformed or non-JSON object must not be used as evidence.
        }
        break;
      }
    }
  }
  return objects;
}

function parseSessionDate(value) {
  if (typeof value !== 'string') return null;
  const iso = value.match(/^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/);
  const us = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:$|\s)/);
  let date = iso?.[1] ?? null;
  if (!date && us) {
    const year = us[3].length === 2 ? '20' + us[3] : us[3];
    date = year + '-' + us[1].padStart(2, '0') + '-' + us[2].padStart(2, '0');
  }
  if (!date) return null;
  const timestamp = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date ? date : null;
}

function parseBreadthValue(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  if (!/^\d{1,3}(?:\.\d+)?%?$/.test(text)) return null;
  const value = Number(text.replace(/%$/, ''));
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}

export function parseBarchartBreadthPage({
  seriesKey, symbol, sourceUrl, snapshotDate, html,
}) {
  const matches = extractCurrentSymbolObjects(html).filter(
    (quote) => typeof quote.symbol === 'string' && quote.symbol.toUpperCase() === symbol.toUpperCase()
  );
  for (const quote of matches) {
    const value = parseBreadthValue(quote.lastPrice);
    // Session date takes precedence; tradeTime is usable only with a full date.
    const sourceDate = parseSessionDate(quote.sessionDate)
      ?? parseSessionDate(quote.tradeDate)
      ?? parseSessionDate(quote.tradeTime);
    if (value === null || sourceDate !== snapshotDate) continue;
    return {
      date: sourceDate,
      series_key: seriesKey,
      symbol,
      name: quote.symbolName || seriesKey,
      value,
      source: 'barchart',
      source_url: sourceUrl,
    };
  }
  if (matches.some((quote) => parseBreadthValue(quote.lastPrice) !== null)) {
    throw new Error('Barchart quote for ' + seriesKey + ' has no verified session date matching ' + snapshotDate);
  }
  throw new Error('Could not parse a symbol-specific Barchart Last Price for ' + seriesKey);
}

export async function fetchBarchartBreadthSeries({
  seriesKey, symbol, sourceUrl, snapshotDate, fetchFn = fetch,
}) {
  const response = await fetchFn(sourceUrl, {
    headers: {
      'user-agent': 'stock-signals-indicators/0.1',
      accept: 'text/html',
    },
  });
  if (!response.ok) {
    throw new Error('Barchart fetch failed for ' + seriesKey + ': ' + response.status + ' ' + response.statusText);
  }
  const html = await response.text();
  return parseBarchartBreadthPage({ seriesKey, symbol, sourceUrl, snapshotDate, html });
}
