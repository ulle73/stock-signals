import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_REFRESH_EXECUTION_MODES,
  buildDailyRefreshDecision,
} from '../lib/utils/daily-refresh-check.js';

const afterCloseNow = new Date('2026-06-16T22:00:00.000Z');

test('daily refresh check skips when all tracked datasets are current', () => {
  const decision = buildDailyRefreshDecision({
    latestPriceDate: '2026-06-16',
    latestBenchmarkDate: '2026-06-16',
    latestMarketSignalDate: '2026-06-16',
    latestPositionSignalDate: '2026-06-16',
    now: afterCloseNow,
  });

  assert.equal(decision.refreshNeeded, false);
  assert.equal(decision.staleTargets.length, 0);
  assert.match(decision.reason, /current for expected market date 2026-06-16/i);
});

test('daily refresh check requests rerun when raw prices are stale', () => {
  const decision = buildDailyRefreshDecision({
    latestPriceDate: '2026-06-12',
    latestBenchmarkDate: '2026-06-12',
    latestMarketSignalDate: '2026-06-12',
    latestPositionSignalDate: '2026-06-12',
    now: new Date('2026-06-16T12:30:00.000Z'),
  });

  assert.equal(decision.expectedLatestMarketDate, '2026-06-15');
  assert.equal(decision.refreshNeeded, true);
  assert.deepEqual(
    decision.staleTargets.map((target) => target.label),
    [
      'stock_daily_prices',
      'benchmark_daily_prices:SPY',
      'market_series:SP500+VIXCLS',
      'market_signal_daily',
      'position_signal_daily',
    ]
  );
});

test('daily refresh check requests rerun when downstream signals are stale', () => {
  const decision = buildDailyRefreshDecision({
    latestPriceDate: '2026-06-16',
    latestBenchmarkDate: '2026-06-16',
    latestMarketSignalDate: '2026-06-15',
    latestPositionSignalDate: '2026-06-16',
    now: afterCloseNow,
  });

  assert.equal(decision.refreshNeeded, true);
  assert.deepEqual(
    decision.staleTargets.map((target) => target.label),
    ['market_signal_daily']
  );
});

test('daily refresh check accepts high partial source coverage when derived data is current', () => {
  const decision = buildDailyRefreshDecision({
    latestPriceDate: '2026-06-16',
    latestBenchmarkDate: '2026-06-16',
    latestMarketSignalDate: '2026-06-16',
    latestPositionSignalDate: '2026-06-16',
    priceTickerCountForExpectedDate: 506,
    activeTickerCount: 507,
    now: afterCloseNow,
  });

  assert.equal(decision.executionMode, DAILY_REFRESH_EXECUTION_MODES.SKIP);
  assert.equal(decision.rawDataNeeded, false);
  assert.equal(decision.derivedCalculationNeeded, false);
  assert.equal(decision.targets.find((target) => target.label === 'stock_daily_prices:coverage')?.coveragePercent, 99.8);
});

test('daily refresh check calculates only when high partial source coverage exists and signals are stale', () => {
  const decision = buildDailyRefreshDecision({
    latestPriceDate: '2026-06-16',
    latestBenchmarkDate: '2026-06-16',
    latestMarketSignalDate: '2026-06-15',
    latestPositionSignalDate: '2026-06-15',
    priceTickerCountForExpectedDate: 506,
    activeTickerCount: 507,
    now: afterCloseNow,
  });

  assert.equal(decision.executionMode, DAILY_REFRESH_EXECUTION_MODES.CALCULATE_ONLY);
  assert.equal(decision.rawDataNeeded, false);
  assert.equal(decision.derivedCalculationNeeded, true);
});

test('daily refresh check fetches when expected-date ticker coverage falls below 98 percent', () => {
  const decision = buildDailyRefreshDecision({
    latestPriceDate: '2026-06-16',
    latestBenchmarkDate: '2026-06-16',
    latestMarketSignalDate: '2026-06-16',
    latestPositionSignalDate: '2026-06-16',
    priceTickerCountForExpectedDate: 496,
    activeTickerCount: 507,
    now: afterCloseNow,
  });

  assert.equal(decision.executionMode, DAILY_REFRESH_EXECUTION_MODES.FETCH_AND_CALCULATE);
  assert.equal(decision.rawDataNeeded, true);
  assert.equal(decision.derivedCalculationNeeded, true);
});

test('daily refresh check calculates only when source data is current and signals are stale', () => {
  const decision = buildDailyRefreshDecision({
    latestPriceDate: '2026-06-16',
    latestBenchmarkDate: '2026-06-16',
    latestMarketSignalDate: '2026-06-15',
    latestPositionSignalDate: '2026-06-16',
    priceTickerCountForExpectedDate: 507,
    activeTickerCount: 507,
    now: afterCloseNow,
  });

  assert.equal(decision.executionMode, DAILY_REFRESH_EXECUTION_MODES.CALCULATE_ONLY);
  assert.equal(decision.rawDataNeeded, false);
  assert.equal(decision.derivedCalculationNeeded, true);
});

test('daily refresh check defers source recovery while an earlier source fetch is running', () => {
  const decision = buildDailyRefreshDecision({
    latestPriceDate: '2026-06-15',
    latestBenchmarkDate: '2026-06-15',
    latestMarketSignalDate: '2026-06-15',
    latestPositionSignalDate: '2026-06-15',
    priceTickerCountForExpectedDate: 0,
    activeTickerCount: 507,
    runningFetchRunCount: 1,
    now: afterCloseNow,
  });

  assert.equal(decision.executionMode, DAILY_REFRESH_EXECUTION_MODES.DEFER);
  assert.equal(decision.refreshNeeded, false);
});

test('daily refresh check does not trigger duplicate work while fetch is already running', () => {
  const decision = buildDailyRefreshDecision({
    latestPriceDate: '2026-06-12',
    latestBenchmarkDate: '2026-06-12',
    latestMarketSignalDate: '2026-06-12',
    latestPositionSignalDate: '2026-06-12',
    runningFetchRunCount: 1,
    now: new Date('2026-06-16T12:30:00.000Z'),
  });

  assert.equal(decision.refreshNeeded, false);
  assert.equal(decision.blockedByRunningFetch, true);
  assert.match(decision.reason, /already running/i);
});
