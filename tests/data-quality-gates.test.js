import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSignalDataQualityRows } from '../lib/utils/data-quality-gates.js';

function getGate(rows, gateKey) {
  return rows.find((row) => row.gate_key === gateKey);
}

test('buildSignalDataQualityRows marks all gates pass when datasets are current and complete', () => {
  const rows = buildSignalDataQualityRows({
    activeTickerCount: 500,
    latestPriceDate: '2026-06-26',
    priceTickerCountForDate: 500,
    latestBenchmarkDate: '2026-06-26',
    latestMarketSignalDate: '2026-06-26',
    latestMarketSpxDate: '2026-06-26',
    latestMarketVixDate: '2026-06-26',
    marketSignalInputsMatch: true,
    positionFactInputsMatch: true,
    latestPositionFactsDate: '2026-06-26',
    positionSpxObservationDate: '2026-06-26',
    positionVixObservationDate: '2026-06-26',
    latestRelativeStrengthDate: '2026-06-26',
    relativeStrengthTickerCountForDate: 500,
    latestIntradaySessionDate: '2026-06-26',
    intradayTickerCountForDate: 500,
    latestOccReportDate: '2026-06-26',
    latestFinraDate: '2026-06-26',
    latestR3twDate: '2026-06-26',
    latestMmtwDate: '2026-06-26',
    latestIvolDate: '2026-06-26',
    ivolTotalCount: 17,
    ivolActiveCount: 17,
    ivolMissingAssetKeys: [],
  }, { expectedDate: '2026-06-26' });

  assert.equal(rows.length, 13);
  assert.ok(rows.every((row) => row.status === 'pass'));

  assert.deepEqual(getGate(rows, 'stock_daily_price_coverage').details, {
    observed_count: 500,
    expected_count: 500,
    coverage_ratio: 1,
    coverage_percent: 100,
    pass_coverage_threshold: 1,
    warn_coverage_threshold: 0.95,
    expected_date: '2026-06-26',
  });
});

test('buildSignalDataQualityRows blocks stale core layers and distinguishes warning vs blocking auxiliary gates', () => {
  const rows = buildSignalDataQualityRows({
    activeTickerCount: 500,
    latestPriceDate: '2026-06-23',
    priceTickerCountForDate: 490,
    latestBenchmarkDate: '2026-06-24',
    latestMarketSignalDate: '2026-06-23',
    latestMarketSpxDate: '2026-06-23',
    latestMarketVixDate: '2026-06-23',
    latestPositionFactsDate: '2026-06-23',
    positionSpxObservationDate: '2026-06-23',
    positionVixObservationDate: '2026-06-23',
    latestRelativeStrengthDate: '2026-06-24',
    relativeStrengthTickerCountForDate: 470,
    latestIntradaySessionDate: '2026-06-24',
    intradayTickerCountForDate: 390,
    latestOccReportDate: '2026-06-23',
    latestFinraDate: '2026-06-20',
    latestIvolDate: '2026-06-23',
    ivolTotalCount: 17,
    ivolActiveCount: 15,
    ivolMissingAssetKeys: ['gdx_gold_miners', 'gld_gold'],
  }, { expectedDate: '2026-06-24' });

  assert.equal(getGate(rows, 'stock_daily_prices_freshness').status, 'block');
  assert.equal(getGate(rows, 'stock_daily_prices_freshness').details.stale_by_market_days, 1);

  assert.equal(getGate(rows, 'market_signal_freshness').status, 'block');
  assert.equal(getGate(rows, 'position_facts_freshness').status, 'block');
  assert.equal(getGate(rows, 'relative_strength_freshness').status, 'pass');

  assert.equal(getGate(rows, 'stock_daily_price_coverage').status, 'warn');
  assert.equal(getGate(rows, 'stock_daily_price_coverage').details.coverage_percent, 98);

  assert.equal(getGate(rows, 'relative_strength_coverage').status, 'block');
  assert.equal(getGate(rows, 'relative_strength_coverage').details.coverage_percent, 94);

  assert.equal(getGate(rows, 'intraday_60m_coverage').status, 'block');
  assert.equal(getGate(rows, 'occ_volume_totals_freshness').status, 'warn');
  assert.equal(getGate(rows, 'finra_short_volume_freshness').status, 'block');
  assert.equal(getGate(rows, 'ivol_rvol_freshness').status, 'warn');

  const ivolSourceStatus = getGate(rows, 'ivol_rvol_source_status');
  assert.equal(ivolSourceStatus.status, 'warn');
  assert.deepEqual(ivolSourceStatus.details.missing_asset_keys, ['gdx_gold_miners', 'gld_gold']);
});

test('buildSignalDataQualityRows blocks missing snapshots explicitly', () => {
  const rows = buildSignalDataQualityRows({
    activeTickerCount: 500,
    latestPriceDate: null,
    priceTickerCountForDate: 0,
    latestBenchmarkDate: null,
    latestMarketSignalDate: null,
    latestPositionFactsDate: null,
    latestRelativeStrengthDate: null,
    relativeStrengthTickerCountForDate: 0,
    latestIntradaySessionDate: null,
    intradayTickerCountForDate: 0,
    latestOccReportDate: null,
    latestFinraDate: null,
    latestIvolDate: null,
    ivolTotalCount: 0,
    ivolActiveCount: 0,
    ivolMissingAssetKeys: [],
  }, { expectedDate: '2026-06-24' });

  assert.equal(getGate(rows, 'stock_daily_prices_freshness').reason_code, 'missing');
  assert.equal(getGate(rows, 'position_facts_freshness').reason_code, 'missing');
  assert.equal(getGate(rows, 'intraday_60m_coverage').reason_code, 'missing');
  assert.equal(getGate(rows, 'ivol_rvol_source_status').reason_code, 'missing_snapshot');
});

test('Barchart freshness requires each series for the expected session and reports gaps', () => {
  const expectedDate = '2026-12-17';
  const gate = (latestR3twDate, latestMmtwDate) => getGate(
    buildSignalDataQualityRows({ latestR3twDate, latestMmtwDate }, { expectedDate }),
    'barchart_breadth_freshness'
  );
  assert.equal(gate(expectedDate, expectedDate).status, 'pass');
  assert.equal(gate(expectedDate, '2026-12-16').status, 'warn');
  assert.equal(gate(expectedDate, '2026-09-02').status, 'block');
  assert.equal(gate(expectedDate, null).reason_code, 'missing');
  assert.equal(gate(expectedDate, '2026-12-18').reason_code, 'future_date');
  assert.deepEqual(gate(expectedDate, '2026-12-16').details.stale_by_market_days, { R3TW: 0, MMTW: 1 });
});

test('derived-row freshness requires the underlying SP500 and VIX observation dates', () => {
  const expectedDate = '2026-12-17';
  const base = {
    latestMarketSignalDate: expectedDate,
    latestMarketSpxDate: expectedDate,
    latestMarketVixDate: '2026-12-16',
    latestPositionFactsDate: expectedDate,
    positionSpxObservationDate: '2026-12-16',
    positionVixObservationDate: '2026-12-16',
  };
  const rows = buildSignalDataQualityRows(base, { expectedDate });
  const regime = getGate(rows, 'market_signal_freshness');
  assert.equal(regime.status, 'block');
  assert.deepEqual(regime.details.mismatched_inputs, ['vix']);
  const position = getGate(rows, 'position_facts_freshness');
  assert.equal(position.status, 'block');
  assert.deepEqual(position.details.mismatched_inputs, ['sp500_observation', 'vix_observation']);
  const freshRows = buildSignalDataQualityRows({
    ...base, latestMarketVixDate: expectedDate,
    marketSignalInputsMatch: true, positionFactInputsMatch: true,
    positionSpxObservationDate: expectedDate, positionVixObservationDate: expectedDate,
  }, { expectedDate });
  assert.equal(getGate(freshRows, 'market_signal_freshness').status, 'pass');
  assert.equal(getGate(freshRows, 'position_facts_freshness').status, 'pass');
  const futureRows = buildSignalDataQualityRows({ ...base, latestMarketVixDate: '2026-12-18' }, { expectedDate });
  assert.equal(getGate(futureRows, 'market_signal_freshness').reason_code, 'future_date');
});

test('current fallback dates are not enough: both derived rows must match selected values', () => {
  const expectedDate = '2026-12-17';
  const base = {
    latestMarketSignalDate: expectedDate,
    latestMarketSpxDate: expectedDate,
    latestMarketVixDate: expectedDate,
    latestPositionFactsDate: expectedDate,
    positionSpxObservationDate: expectedDate,
    positionVixObservationDate: expectedDate,
    marketSpxSource: 'fred:SP500',
    marketVixSource: 'yahoo:^VIX',
    marketSignalInputsMatch: true,
    positionFactInputsMatch: true,
  };
  const rows = buildSignalDataQualityRows(base, { expectedDate });
  for (const key of ['market_signal_freshness', 'position_facts_freshness']) {
    assert.equal(getGate(rows, key).status, 'pass');
    assert.deepEqual(getGate(rows, key).details.input_sources, { sp500: 'fred:SP500', vix: 'yahoo:^VIX' });
  }
  const stale = buildSignalDataQualityRows({ ...base, marketSignalInputsMatch: false, positionFactInputsMatch: false }, { expectedDate });
  for (const key of ['market_signal_freshness', 'position_facts_freshness']) {
    assert.equal(getGate(stale, key).status, 'block');
    assert.equal(getGate(stale, key).reason_code, 'input_value_mismatch');
  }
});
