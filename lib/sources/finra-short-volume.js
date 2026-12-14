const FINRA_BASE_URL = 'https://cdn.finra.org/equity/regsho/daily';

function toNumeric(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toIsoDate(compactDate) {
  return `${compactDate.slice(0, 4)}-${compactDate.slice(4, 6)}-${compactDate.slice(6, 8)}`;
}

const FINRA_MARKETS = new Set(['CNMS', 'FNQC', 'FNRA', 'FNSQ', 'FNYX', 'FORF']);

export function buildFinraShortVolumeUrl(date, market = 'CNMS') {
  const normalizedMarket = String(market).trim().toUpperCase();
  if (!FINRA_MARKETS.has(normalizedMarket)) {
    throw new Error(`Unsupported FINRA short-volume market: ${market}`);
  }

  const compactDate = date.replaceAll('-', '');
  return `${FINRA_BASE_URL}/${normalizedMarket}shvol${compactDate}.txt`;
}

export function parseFinraShortVolumeFile(text) {
  const [headerLine, ...lines] = text.trim().split(/\r?\n/);
  const expectedHeader = 'Date|Symbol|ShortVolume|ShortExemptVolume|TotalVolume|Market';

  if (headerLine.trim() !== expectedHeader) {
    throw new Error('Could not parse FINRA short-volume file header');
  }

  return lines
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split('|'))
    .filter((cells) => cells.length >= 6 && /^\d{8}$/.test(cells[0]))
    .map((cells) => ({
      date: toIsoDate(cells[0]),
      symbol: cells[1],
      short_volume: toNumeric(cells[2]),
      short_exempt_volume: toNumeric(cells[3]),
      total_volume: toNumeric(cells[4]),
      market: cells[5],
    }));
}

export function selectFinraShortVolumeRow(rows, symbol) {
  return rows.find((row) => row.symbol === symbol) ?? null;
}

export async function fetchFinraShortVolumeRow(date, symbol = 'PLCE', marketOrFetchFn = 'CNMS', fetchFn = fetch) {
  // Preserve the original third-argument fetchFn signature used by existing tests/callers.
  const market = typeof marketOrFetchFn === 'string' ? marketOrFetchFn : 'CNMS';
  const resolvedFetch = typeof marketOrFetchFn === 'function' ? marketOrFetchFn : fetchFn;
  const url = buildFinraShortVolumeUrl(date, market);
  const response = await resolvedFetch(url, {
    headers: {
      'user-agent': 'stock-signals-indicators/0.1',
      accept: 'text/plain',
    },
  });

  // FINRA's CDN uses both 404 and 403 for report files that are not published/available yet.
  // These dates are retried on the next run because the database watermark does not advance.
  if (response.status === 404 || response.status === 403) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`FINRA fetch failed for ${date}: ${response.status} ${response.statusText}`);
  }

  const text = await response.text();
  const rows = parseFinraShortVolumeFile(text);
  const row = selectFinraShortVolumeRow(rows, symbol);

  if (!row) {
    return null;
  }

  return {
    ...row,
    source: 'finra',
    source_url: url,
  };
}
