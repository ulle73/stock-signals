import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTickerMarkovStrategyStudy,
  DEFAULT_TICKER_MARKOV_STRATEGIES,
} from '../lib/utils/ticker-markov-strategy-study.js';

test('default ticker Markov strategies no longer include exclude-bottom-bear variants', () => {
  const names = DEFAULT_TICKER_MARKOV_STRATEGIES.map((strategy) => strategy.name);

  assert.equal(
    names.some((name) => name.includes('exclude_bottom_20_bear')),
    false
  );
});

test('ticker Markov strategies only hold signal-aligned names by side', () => {
  const study = buildTickerMarkovStrategyStudy({
    priceRows: [
      { ticker: 'AAA', date: '2026-01-01', open: '100', close: '100', adj_close: '100' },
      { ticker: 'AAA', date: '2026-01-02', open: '101', close: '101', adj_close: '101' },
      { ticker: 'AAA', date: '2026-01-03', open: '102', close: '102', adj_close: '102' },
      { ticker: 'BBB', date: '2026-01-01', open: '100', close: '100', adj_close: '100' },
      { ticker: 'BBB', date: '2026-01-02', open: '99', close: '99', adj_close: '99' },
      { ticker: 'BBB', date: '2026-01-03', open: '98', close: '98', adj_close: '98' },
      { ticker: 'CCC', date: '2026-01-01', open: '100', close: '100', adj_close: '100' },
      { ticker: 'CCC', date: '2026-01-02', open: '98', close: '98', adj_close: '98' },
      { ticker: 'CCC', date: '2026-01-03', open: '97' },
    ],
    markovRows: [
      { ticker: 'AAA', date: '2026-01-01', markov_total: '0.60', sample_size: 60, signal: 'bull' },
      { ticker: 'BBB', date: '2026-01-01', markov_total: '0.85', sample_size: 60, signal: 'neutral' },
      { ticker: 'CCC', date: '2026-01-01', markov_total: '-0.90', sample_size: 60, signal: 'sell' },
    ],
    strategies: [
      { name: 'long_only', size: 2, side: 'long', rebalanceFrequency: 'daily', holdingDays: 1, minSampleSize: 50 },
      { name: 'short_only', size: 2, side: 'short', rebalanceFrequency: 'daily', holdingDays: 1, minSampleSize: 50 },
    ],
  });

  const longRow = study.dailyRows.find((row) => row.strategy_name === 'long_only');
  const shortRow = study.dailyRows.find((row) => row.strategy_name === 'short_only');

  assert.deepEqual(longRow?.tickers, ['AAA']);
  assert.deepEqual(shortRow?.tickers, ['CCC']);
});

test('ticker Markov study uses adjusted opens and SPY benchmark bars without contaminating equal-weight constituents', () => {
  const study = buildTickerMarkovStrategyStudy({
    priceRows: [
      { ticker: 'AAA', date: '2026-01-01', open: '90', close: '100', adj_close: '80' },
      { ticker: 'AAA', date: '2026-01-02', open: '100', close: '110', adj_close: '99' },
      { ticker: 'AAA', date: '2026-01-03', open: '110', close: '120', adj_close: '108' },
    ],
    benchmarkRows: [
      { ticker: 'SPY', date: '2026-01-01', open: '100', close: '105', adj_close: '100' },
      { ticker: 'SPY', date: '2026-01-02', open: '110', close: '115', adj_close: '110' },
      { ticker: 'SPY', date: '2026-01-03', open: '115', close: '120', adj_close: '115' },
    ],
    markovRows: [
      { ticker: 'AAA', date: '2026-01-01', markov_total: '0.60', sample_size: 60, signal: 'bull' },
    ],
    strategies: [
      { name: 'adjusted_open_check', size: 1, side: 'long', rebalanceFrequency: 'daily', holdingDays: 1, minSampleSize: 50 },
    ],
    spreadBps: 0,
  });

  const row = study.dailyRows[0];
  const adjustedEntry = 100 * (99 / 110);
  const adjustedExit = 110 * (108 / 120);
  const adjustedSpyEntry = 110 * (110 / 115);
  const adjustedSpyExit = 115 * (115 / 120);

  assert.equal(row.gross_return, Number((adjustedExit / adjustedEntry - 1).toFixed(6)));
  assert.equal(row.spy_return, Number((adjustedSpyExit / adjustedSpyEntry - 1).toFixed(6)));
  assert.equal(row.equal_weight_return, Number((adjustedExit / adjustedEntry - 1).toFixed(6)));
});
