import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accumulateMarketBreadth,
  createMarketBreadthAccumulator,
  finalizeMarketBreadthRows,
} from '../lib/utils/market-breadth.js';

test('market breadth excludes indicators outside the active constituent set', () => {
  const rows = [
    {
      ticker: 'AAPL',
      date: '2026-12-11',
      indicator_price: 101,
      daily_return_pct: 1,
      sma20: 100,
      sma50: 100,
      sma200: 100,
      pct_from_52w_high: 0,
      pct_from_52w_low: 10,
    },
    {
      ticker: 'OLD',
      date: '2026-12-11',
      indicator_price: 99,
      daily_return_pct: -1,
      sma20: 100,
      sma50: 100,
      sma200: 100,
      pct_from_52w_high: -10,
      pct_from_52w_low: 0,
    },
  ];

  const accumulator = createMarketBreadthAccumulator();
  accumulateMarketBreadth(accumulator, rows, new Set(['AAPL']));
  const [breadth] = finalizeMarketBreadthRows(accumulator);

  assert.equal(breadth.active_ticker_count, 1);
  assert.equal(breadth.advancers, 1);
  assert.equal(breadth.decliners, 0);
  assert.equal(breadth.valid_sma20_count, 1);
  assert.equal(breadth.above_sma20_count, 1);
  assert.equal(breadth.is_valid_signal_date, true);
});
