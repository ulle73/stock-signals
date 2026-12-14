import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enumerateUsEquityMarketDates,
  getRecentUsEquityMarketDates,
  resolveUsEquityReportDates,
} from '../lib/utils/market-report-dates.js';
import { isUsEquityMarketDate } from '../lib/utils/us-market-calendar.js';

test('recent market report dates skip weekends and US exchange holidays', () => {
  const dates = getRecentUsEquityMarketDates('2026-11-30', 5);

  assert.deepEqual(dates, [
    '2026-11-23',
    '2026-11-24',
    '2026-11-25',
    '2026-11-27',
    '2026-11-30',
  ]);
  assert.equal(dates.some(date => date === '2026-11-26'), false);
  assert.ok(dates.every(isUsEquityMarketDate));
});

test('first report run backfills the latest 20 completed market sessions', () => {
  const dates = resolveUsEquityReportDates(null, '2026-12-14');

  assert.equal(dates.length, 20);
  assert.equal(dates.at(-1), '2026-12-14');
  assert.ok(dates.every(isUsEquityMarketDate));
});

test('subsequent report runs recheck the last five sessions for late files', () => {
  assert.deepEqual(
    resolveUsEquityReportDates('2026-12-11', '2026-12-14'),
    ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14']
  );
});

test('report backfill catches up older gaps and filters exchange holidays', () => {
  assert.deepEqual(
    resolveUsEquityReportDates('2026-11-18', '2026-11-30'),
    ['2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-27', '2026-11-30']
  );
});

test('explicit report date ranges exclude weekends and market holidays', () => {
  assert.deepEqual(
    enumerateUsEquityMarketDates('2026-11-25', '2026-11-30'),
    ['2026-11-25', '2026-11-27', '2026-11-30']
  );
});
