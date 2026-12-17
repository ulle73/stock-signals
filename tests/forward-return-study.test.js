import test from 'node:test';
import assert from 'node:assert/strict';
import { runForwardReturnStudy } from '../lib/utils/forward-return-study.js';

const registry = {
  getField(key) {
    return {
      key,
      allowedOperators: ['=', '!=', '>', '>=', '<', '<=', 'between', 'changed_to', 'changed_from', 'crossed_above', 'crossed_below', 'is_true', 'is_false'],
      type: key === 'tf_sync.state' ? 'enum' : 'number',
    };
  },
};

test('forward horizon study detects composite signal starts and summarizes returns per horizon', () => {
  const bars = [
    { date: '2026-01-02', price: 100, values: { 'tf_sync.state': 'neutral', 'market.pct_above_50': 48 } },
    { date: '2026-01-05', price: 102, values: { 'tf_sync.state': 'green', 'market.pct_above_50': 55 } },
    { date: '2026-01-06', price: 101, values: { 'tf_sync.state': 'green', 'market.pct_above_50': 56 } },
    { date: '2026-01-07', price: 105, values: { 'tf_sync.state': 'red', 'market.pct_above_50': 47 } },
    { date: '2026-01-08', price: 107, values: { 'tf_sync.state': 'green', 'market.pct_above_50': 58 } },
    { date: '2026-01-09', price: 110, values: { 'tf_sync.state': 'green', 'market.pct_above_50': 59 } },
    { date: '2026-01-12', price: 112, values: { 'tf_sync.state': 'green', 'market.pct_above_50': 60 } },
    { date: '2026-01-13', price: 109, values: { 'tf_sync.state': 'neutral', 'market.pct_above_50': 49 } },
    { date: '2026-01-14', price: 111, values: { 'tf_sync.state': 'neutral', 'market.pct_above_50': 50 } }
  ];

  const result = runForwardReturnStudy(
    {
      name: 'tf-sync-forward',
      studyType: 'forward_horizon',
      returnInstrument: 'SPY',
      maxHorizonDays: 2,
      outOfSampleStartDate: '2026-01-08',
      allowOverlappingEvents: false,
      eventMode: 'signal_start',
      conditionMode: 'ALL',
      conditions: [
        { field: 'tf_sync.state', operator: 'changed_to', value: 'green' },
        { field: 'market.pct_above_50', operator: '>', value: 50 },
      ],
    },
    { bars, registry }
  );

  assert.equal(result.eventCount, 2);
  assert.deepEqual(result.events.map((item) => item.signal_date), ['2026-01-05', '2026-01-08']);
  assert.deepEqual(result.events.map((item) => item.entry_date), ['2026-01-06', '2026-01-09']);
  assert.equal(result.horizons.length, 2);
  assert.equal(result.horizons[0].horizon_days, 1);
  assert.equal(result.horizons[0].sample_count, 2);
  assert.equal(result.horizons[0].avg_return_pct, 2.89);
  assert.equal(result.horizons[0].baseline.sample_count, 7);
  assert.equal(result.horizons[0].baseline.win_rate_ci_95, null);
  assert.equal(result.horizons[0].out_of_sample.sample_count, 1);
  assert.ok(result.horizons[0].out_of_sample.win_rate_ci_95.lower_pct <= 100);
  assert.ok(result.horizons[0].out_of_sample.win_rate_ci_95.upper_pct >= 100);
  assert.equal(result.horizons[1].horizon_days, 2);
  assert.equal(result.horizons[1].sample_count, 2);
  assert.equal(result.horizons[1].baseline.sample_count, 6);
  assert.equal(result.horizons[1].out_of_sample.sample_count, 1);
  assert.equal(result.outOfSampleStartDate, '2026-01-08');
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /best-horizon summary/);
});
