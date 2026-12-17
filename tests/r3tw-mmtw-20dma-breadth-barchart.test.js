import test from 'node:test';
import assert from 'node:assert/strict';
import * as barchartBreadthSource from '../lib/sources/barchart-breadth.js';
import { fetchBarchartBreadthSeries, parseBarchartBreadthPage } from '../lib/sources/barchart-breadth.js';
import { buildR3twMmtw20dmaBreadthIndicatorRows } from '../lib/indicators/r3tw-mmtw-20dma-breadth-barchart.js';
import { buildExternalBreadthUpsertStatements } from '../lib/repositories/barchart-breadth.js';
import { buildR3twMmtw20dmaBreadthIndicatorUpsertStatements } from '../lib/repositories/r3tw-mmtw-breadth-indicator.js';

test('parseBarchartBreadthPage reads the rendered quote-header Last Price before later pivot values', () => {
  const pageText = `
    Percent of Stocks Above 20-Day Average ($MMTW)
    Last Price 53.72
    +1.24 (+2.36%)
    Quote Overview
    Key Turning Points
    Last Price 41.07
  `;

  assert.deepEqual(
    parseBarchartBreadthPage({
      seriesKey: 'MMTW',
      symbol: '$MMTW',
      sourceUrl: 'https://www.barchart.com/stocks/quotes/%24MMTW',
      snapshotDate: '2026-05-07',
      pageText,
    }),
    {
      date: '2026-05-07',
      series_key: 'MMTW',
      symbol: '$MMTW',
      name: 'Percent of Stocks Above 20-Day Average',
      value: 53.72,
      source: 'barchart',
      source_url: 'https://www.barchart.com/stocks/quotes/%24MMTW',
    }
  );
});

test('parseBarchartBreadthPage accepts a split-line Last Price and rejects blocked or invalid pages', () => {
  const pageText = `
    Russell 3000 Stocks Above 20-Day Average ($R3TW)
    Last Price
    53.52
    Key Turning Points
    Last Price 49.44
  `;

  assert.equal(parseBarchartBreadthPage({
    seriesKey: 'R3TW',
    symbol: '$R3TW',
    sourceUrl: 'https://www.barchart.com/stocks/quotes/%24R3TW',
    snapshotDate: '2026-05-07',
    pageText,
  }).value, 53.52);

  assert.throws(() => parseBarchartBreadthPage({
    seriesKey: 'R3TW',
    symbol: '$R3TW',
    sourceUrl: 'https://www.barchart.com/stocks/quotes/%24R3TW',
    snapshotDate: '2026-05-07',
    pageText: 'Checking your browser before accessing barchart.com',
  }), /R3TW|Barchart|quote/i);

  assert.throws(() => parseBarchartBreadthPage({
    seriesKey: 'R3TW',
    symbol: '$R3TW',
    sourceUrl: 'https://www.barchart.com/stocks/quotes/%24R3TW',
    snapshotDate: '2026-05-07',
    pageText: 'Russell 3000 Stocks Above 20-Day Average ($R3TW)\nLast Price 125.4',
  }), /0.*100|range|R3TW|Barchart/i);

  assert.throws(() => parseBarchartBreadthPage({
    seriesKey: 'R3TW',
    symbol: '$R3TW',
    sourceUrl: 'https://www.barchart.com/stocks/quotes/%24R3TW',
    snapshotDate: '2026-05-07',
    pageText: `Percent of Stocks Above 20-Day Average ($MMTW)
Last Price 53.72`,
  }), /requested Barchart symbol/i);

  assert.throws(() => parseBarchartBreadthPage({
    seriesKey: 'R3TW',
    symbol: '$R3TW',
    sourceUrl: 'https://www.barchart.com/stocks/quotes/%24R3TW',
    snapshotDate: '2026-05-07',
    pageText: `Russell 3000 Stocks Above 20-Day Average ($R3TW)
Key Turning Points
Last Price 53.52`,
  }), /quote-header Last Price/i);

});

test('fetchBarchartBreadthSeries reads the rendered browser page and closes the page', async () => {
  const pageText = `Russell 3000 Stocks Above 20-Day Average ($R3TW)\nLast Price 53.52`;
  let navigatedUrl = null;
  let pageClosed = false;
  const page = {
    goto: async (url) => {
      navigatedUrl = url;
      return { ok: () => true, status: () => 200 };
    },
    waitForFunction: async () => {},
    locator: (selector) => ({
      innerText: async () => {
        assert.equal(selector, 'body');
        return pageText;
      },
    }),
    title: async () => 'Russell 3000 Stocks Above 20-Day Average',
    close: async () => { pageClosed = true; },
  };
  const browser = {
    newPage: async () => page,
  };

  const row = await fetchBarchartBreadthSeries({
    seriesKey: 'R3TW',
    symbol: '$R3TW',
    sourceUrl: 'https://www.barchart.com/stocks/quotes/%24R3TW',
    snapshotDate: '2026-05-07',
    browser,
    fetchFn: async () => ({ ok: true, text: async () => '<html></html>' }),
  });

  assert.equal(navigatedUrl, 'https://www.barchart.com/stocks/quotes/%24R3TW');
  assert.equal(pageClosed, true);
  assert.equal(row.value, 53.52);
});

test('Barchart snapshot decision skips before close and refuses to backdate a live quote', () => {
  assert.deepEqual(
    barchartBreadthSource.getBarchartSnapshotDecision({
      now: new Date('2026-12-17T21:29:00.000Z'),
    }),
    {
      snapshotDate: '2026-12-16',
      shouldFetch: false,
      reason: 'market_close_not_reached',
    }
  );

  assert.deepEqual(
    barchartBreadthSource.getBarchartSnapshotDecision({
      now: new Date('2026-12-17T22:30:00.000Z'),
    }),
    {
      snapshotDate: '2026-12-17',
      shouldFetch: true,
      reason: 'market_close_reached',
    }
  );

  assert.throws(() => barchartBreadthSource.getBarchartSnapshotDecision({
    now: new Date('2026-12-17T22:30:00.000Z'),
    configuredDate: '2026-12-16',
  }), /latest completed US equity market date/i);

  assert.deepEqual(
    barchartBreadthSource.getBarchartSnapshotDecision({
      now: new Date('2026-12-19T23:00:00.000Z'),
    }),
    {
      snapshotDate: '2026-12-18',
      shouldFetch: false,
      reason: 'market_close_not_reached',
    }
  );

  assert.throws(() => barchartBreadthSource.getBarchartSnapshotDecision({
    now: new Date('2026-12-19T23:00:00.000Z'),
    configuredDate: '2026-12-19',
  }), /must be a US equity market date/i);

});

test('buildExternalBreadthUpsertStatements stores raw Barchart breadth values for R3TW and MMTW', () => {
  const rows = [
    {
      date: '2026-05-07',
      series_key: 'R3TW',
      symbol: '$R3TW',
      name: 'Russell 3000 Stocks Above 20-Day Average',
      value: 53.52,
      source: 'barchart',
      source_url: 'https://www.barchart.com/stocks/quotes/%24R3TW',
    },
    {
      date: '2026-05-07',
      series_key: 'MMTW',
      symbol: '$MMTW',
      name: 'MMTW',
      value: 53.72,
      source: 'barchart',
      source_url: 'https://www.barchart.com/stocks/quotes/%24MMTW',
    },
  ];

  const statements = buildExternalBreadthUpsertStatements(rows, 10);

  assert.equal(statements.length, 1);
  assert.match(statements[0].sql, /insert into external_breadth_daily/i);
  assert.deepEqual(statements[0].params, [
    '2026-05-07',
    'R3TW',
    '$R3TW',
    'Russell 3000 Stocks Above 20-Day Average',
    '53.52',
    'barchart',
    'https://www.barchart.com/stocks/quotes/%24R3TW',
    '2026-05-07',
    'MMTW',
    '$MMTW',
    'MMTW',
    '53.72',
    'barchart',
    'https://www.barchart.com/stocks/quotes/%24MMTW',
  ]);
});

test('buildR3twMmtw20dmaBreadthIndicatorRows requires both R3TW and MMTW to cross above 20 on the same date', () => {
  const rows = [
    { date: '2026-05-05', series_key: 'R3TW', value: 19.5 },
    { date: '2026-05-05', series_key: 'MMTW', value: 19.8 },
    { date: '2026-05-06', series_key: 'R3TW', value: 20.5 },
    { date: '2026-05-06', series_key: 'MMTW', value: 19.9 },
    { date: '2026-05-07', series_key: 'R3TW', value: 21.0 },
    { date: '2026-05-07', series_key: 'MMTW', value: 20.1 },
    { date: '2026-05-08', series_key: 'R3TW', value: 19.5 },
    { date: '2026-05-08', series_key: 'MMTW', value: 19.5 },
    { date: '2026-05-11', series_key: 'R3TW', value: 21.1 },
    { date: '2026-05-11', series_key: 'MMTW', value: 20.2 },
  ];

  const indicatorRows = buildR3twMmtw20dmaBreadthIndicatorRows(rows);

  assert.deepEqual(indicatorRows.map((row) => ({
    date: row.date,
    r3tw_cross_up_20: row.r3tw_cross_up_20,
    mmtw_cross_up_20: row.mmtw_cross_up_20,
    r3tw_mmtw_buy_signal: row.r3tw_mmtw_buy_signal,
    r3tw_mmtw_signal: row.r3tw_mmtw_signal,
  })), [
    {
      date: '2026-05-05',
      r3tw_cross_up_20: false,
      mmtw_cross_up_20: false,
      r3tw_mmtw_buy_signal: false,
      r3tw_mmtw_signal: 'none',
    },
    {
      date: '2026-05-06',
      r3tw_cross_up_20: true,
      mmtw_cross_up_20: false,
      r3tw_mmtw_buy_signal: false,
      r3tw_mmtw_signal: 'none',
    },
    {
      date: '2026-05-07',
      r3tw_cross_up_20: false,
      mmtw_cross_up_20: true,
      r3tw_mmtw_buy_signal: false,
      r3tw_mmtw_signal: 'none',
    },
    {
      date: '2026-05-08',
      r3tw_cross_up_20: false,
      mmtw_cross_up_20: false,
      r3tw_mmtw_buy_signal: false,
      r3tw_mmtw_signal: 'none',
    },
    {
      date: '2026-05-11',
      r3tw_cross_up_20: true,
      mmtw_cross_up_20: true,
      r3tw_mmtw_buy_signal: true,
      r3tw_mmtw_signal: 'buy_both_cross_above_20',
    },
  ]);
});


test('buildR3twMmtw20dmaBreadthIndicatorRows does not create crossovers across missing US market sessions', () => {
  const rows = [
    { date: '2026-09-02', series_key: 'R3TW', value: 19.0 },
    { date: '2026-09-02', series_key: 'MMTW', value: 19.0 },
    { date: '2026-12-17', series_key: 'R3TW', value: 21.0 },
    { date: '2026-12-17', series_key: 'MMTW', value: 21.0 },
    { date: '2026-12-18', series_key: 'R3TW', value: 19.0 },
    { date: '2026-12-18', series_key: 'MMTW', value: 19.0 },
    { date: '2026-12-21', series_key: 'R3TW', value: 21.0 },
    { date: '2026-12-21', series_key: 'MMTW', value: 21.0 },
  ];

  const indicatorRows = buildR3twMmtw20dmaBreadthIndicatorRows(rows);

  assert.deepEqual(
    indicatorRows.map((row) => [row.date, row.r3tw_mmtw_buy_signal]),
    [
      ['2026-09-02', false],
      ['2026-12-17', false],
      ['2026-12-18', false],
      ['2026-12-21', true],
    ]
  );
});

test('buildR3twMmtw20dmaBreadthIndicatorUpsertStatements stores raw crossover values and signal fields', () => {
  const rows = [
    {
      date: '2026-05-11',
      r3tw_value: 21.1,
      mmtw_value: 20.2,
      r3tw_cross_up_20: true,
      mmtw_cross_up_20: true,
      r3tw_mmtw_buy_signal: true,
      r3tw_mmtw_signal: 'buy_both_cross_above_20',
    },
  ];

  const statements = buildR3twMmtw20dmaBreadthIndicatorUpsertStatements(rows, 10);

  assert.equal(statements.length, 1);
  assert.match(statements[0].sql, /insert into r3tw_mmtw_20dma_breadth_indicator_daily/i);
  assert.deepEqual(statements[0].params, [
    '2026-05-11',
    '21.1',
    '20.2',
    true,
    true,
    true,
    'buy_both_cross_above_20',
  ]);
});
