import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CORE_MARKET_YAHOO_SYMBOLS,
  EFFECTIVE_MARKET_SERIES_CTE,
  CORE_MARKET_INPUT_CHECKS_CTE,
  filterFinalizedCoreMarketCandles,
} from '../lib/repositories/effective-market-series.js';

test('only exact closed SP500 and VIX index observations are eligible', () => {
  assert.deepEqual(CORE_MARKET_YAHOO_SYMBOLS, ['^GSPC', '^VIX']);
  const rows = [{ date: '2026-12-17' }, { date: '2026-12-18' }];
  for (const symbol of CORE_MARKET_YAHOO_SYMBOLS) {
    assert.deepEqual(filterFinalizedCoreMarketCandles(symbol, rows, '2026-12-17'), [rows[0]]);
  }
  assert.deepEqual(filterFinalizedCoreMarketCandles('SPY', rows, '2026-12-17'), rows);
});

test('both daily calculators, quality gates and refresh check use one effective series', () => {
  for (const file of [
    '../lib/repositories/market-signals.js',
    '../lib/repositories/position-facts.js',
    '../lib/repositories/signal-data-quality.js',
    '../scripts/check-daily-refresh-needed.js',
  ]) {
    const code = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(code, /\$\{EFFECTIVE_MARKET_SERIES_CTE\}/, file);
  }
  const workflow = fs.readFileSync(new URL('../.github/workflows/fetch-daily.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('npm run fetch:macro-matrix-yahoo-proxy'));
  assert.ok(workflow.indexOf('npm run fetch:macro-matrix-yahoo-proxy') < workflow.indexOf('npm run calculate:signals'));
});

// The focused CI job provisions an isolated PostgreSQL service. No application
// database or persisted test data is needed: all source tables are CTE fixtures.
test('PostgreSQL: FRED priority, tail-only exact Yahoo fallback, and strict reconciliation', {
  skip: !process.env.TEST_CORE_MARKET_DATABASE_URL,
}, async () => {
  const { Client } = await import('pg');
  const db = new Client({ connectionString: process.env.TEST_CORE_MARKET_DATABASE_URL });
  await db.connect();
  try {
    const fixture = `with market_series_daily(series_id,date,value,source) as (values
      ('SP500',date '2026-12-14',6800::numeric,'fred'),
      ('SP500',date '2026-12-16',6810::numeric,'fred'),
      ('VIXCLS',date '2026-12-16',17::numeric,'fred'),
      ('VIXCLS',date '2026-12-17',18::numeric,'fred')
    ), macro_matrix_yahoo_proxy_daily(symbol,date,close,source,updated_at) as (values
      ('^GSPC',date '2026-12-15',9999::numeric,'yahoo',timestamptz '2026-12-16 00:00+00'),
      ('^GSPC',date '2026-12-17',6822::numeric,'yahoo',timestamptz '2026-12-17 23:20+00'),
      ('SPY',date '2026-12-17',682::numeric,'yahoo',timestamptz '2026-12-17 23:20+00'),
      ('^VIX',date '2026-12-17',19::numeric,'yahoo',timestamptz '2026-12-17 23:20+00'),
      ('^GSPC',date '2026-12-18',6830::numeric,'yahoo',timestamptz '2026-12-18 23:20+00')
    ), benchmark_daily_prices(ticker,date,close) as (values
      ('SPY',date '2026-12-17',680::numeric),
      ('SPY',date '2026-12-18',680::numeric)
    ), market_signal_daily(date,spx_close,vix) as (values
      (date '2026-12-17',6822::numeric,18::numeric)
    ), position_facts_daily(date,sp500,vix,sp500_observation_date,vix_observation_date) as (values
      (date '2026-12-17',6822::numeric,19::numeric,date '2026-12-17',date '2026-12-17')
    ), ${EFFECTIVE_MARKET_SERIES_CTE}, ${CORE_MARKET_INPUT_CHECKS_CTE}
    select (select json_agg(e order by series_id,date) from effective_market_series e) as chosen,
      (select row_to_json(c) from core_market_input_checks c) as checks`;
    const evaluate = async (sql = fixture) => (await db.query(sql, ['2026-12-17'])).rows[0];
    const { chosen, checks } = await evaluate();
    assert.deepEqual(chosen.map(({ series_id,date,source,value }) => [series_id,date,source,value]), [
      ['SP500','2026-12-14','fred',6800],
      ['SP500','2026-12-16','fred',6810],
      ['SP500','2026-12-17','yahoo',6822],
      ['VIXCLS','2026-12-16','fred',17],
      ['VIXCLS','2026-12-17','fred',18],
    ]);
    assert.equal(checks.sp500_source, 'yahoo:^GSPC');
    assert.equal(checks.vix_source, 'fred:VIXCLS');
    assert.equal(checks.market_signal_inputs_match, true);
    assert.equal(checks.position_fact_inputs_match, false);
    const reconciled = await evaluate(fixture.replace(
      "('SP500',date '2026-12-16',6810::numeric,'fred'),",
      "('SP500',date '2026-12-16',6810::numeric,'fred'), ('SP500',date '2026-12-17',6823::numeric,'fred'),"
    ));
    assert.equal(reconciled.checks.sp500, 6823);
    assert.equal(reconciled.checks.sp500_source, 'fred:SP500');
    assert.equal(reconciled.checks.market_signal_inputs_match, false);
    // FRED still lags. A pre-cutoff, bad, wrong-symbol or non-session Yahoo
    // value must not allow SP500 to pass even though a SPY ETF quote exists.
    for (const variant of [
      fixture.replace("6822::numeric,'yahoo',timestamptz '2026-12-17 23:20+00'", "6822::numeric,'yahoo',timestamptz '2026-12-17 22:29+00'"),
      fixture.replace("6822::numeric,'yahoo'", "'NaN'::numeric,'yahoo'"),
      fixture.replace("6822::numeric,'yahoo'", "0::numeric,'yahoo'"),
      fixture.replace("'^GSPC',date '2026-12-17'", "'SPY',date '2026-12-17'"),
      fixture.replace("('SPY',date '2026-12-17',680::numeric)", "('QQQ',date '2026-12-17',680::numeric)"),
    ]) {
      const bad = await evaluate(variant);
      assert.equal(bad.checks.sp500, null);
      assert.equal(bad.checks.market_signal_inputs_match, false);
    }
    const positionReconciled = await evaluate(fixture.replace(
      "6822::numeric,19::numeric,date '2026-12-17'", "6822::numeric,18::numeric,date '2026-12-17'"
    ));
    assert.equal(positionReconciled.checks.position_fact_inputs_match, true);
  } finally {
    await db.end();
  }
});
