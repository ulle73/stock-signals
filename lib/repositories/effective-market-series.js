// Select the same dated, unadjusted index observations for all daily consumers.
// FRED's historical observations are never overwritten by the reserve source.
export const CORE_MARKET_YAHOO_SYMBOLS = Object.freeze(['^GSPC', '^VIX']);

// Capture the expected session before requesting Yahoo, so a request started
// before the close cutoff cannot store an in-progress core index candle for it.
export function filterFinalizedCoreMarketCandles(symbol, candles, expectedDate) {
  return CORE_MARKET_YAHOO_SYMBOLS.includes(symbol)
    ? candles.filter((row) => row.date <= expectedDate)
    : candles;
}

// All consumers bind $1 to the last completed US equity market session.
export const EFFECTIVE_MARKET_SERIES_CTE = `
core_market_symbols(series_id, yahoo_symbol) as (
  values ('SP500', '^GSPC'), ('VIXCLS', '^VIX')
),
primary_market_series as (
  select f.series_id, f.date, f.value, f.source, f.series_id as source_symbol
  from market_series_daily f
  join core_market_symbols m using (series_id)
  where f.source = 'fred'
    and f.date <= $1::date
    and f.value > 0 and f.value < 'Infinity'::numeric
),
latest_primary_market_dates as (
  select series_id, max(date) as latest_date
  from primary_market_series
  group by series_id
),
effective_market_series as (
  select series_id, date, value, source, source_symbol
  from primary_market_series
  union all
  select m.series_id, y.date, y.close, y.source, y.symbol
  from macro_matrix_yahoo_proxy_daily y
  join core_market_symbols m on m.yahoo_symbol = y.symbol
  join latest_primary_market_dates f on f.series_id = m.series_id
  where y.source = 'yahoo'
    and y.date > f.latest_date and y.date <= $1::date
    and y.close > 0 and y.close < 'Infinity'::numeric
    and y.updated_at >= ((y.date + time '17:30') at time zone 'America/New_York')
    and exists (
      select 1 from benchmark_daily_prices b
      where b.ticker = 'SPY' and b.date = y.date
        and b.close > 0 and b.close < 'Infinity'::numeric
    )
)
`;

// Compare the actual stored daily inputs as well as their session dates.
// A revised FRED observation must trigger recalculation even on the same date.
export const CORE_MARKET_INPUT_CHECKS_CTE = `
expected_core_market_inputs as (
  select
    max(value) filter (where series_id = 'SP500') as sp500,
    max(value) filter (where series_id = 'VIXCLS') as vix,
    max(source || ':' || source_symbol) filter (where series_id = 'SP500') as sp500_source,
    max(source || ':' || source_symbol) filter (where series_id = 'VIXCLS') as vix_source
  from effective_market_series
  where date = $1::date
),
core_market_input_checks as (
  select e.*,
    exists (
      select 1 from market_signal_daily s
      where s.date = $1::date
        and s.spx_close = round(e.sp500, 6)
        and s.vix = round(e.vix, 6)
    ) as market_signal_inputs_match,
    exists (
      select 1 from position_facts_daily p
      where p.date = $1::date
        and p.sp500_observation_date = $1::date
        and p.vix_observation_date = $1::date
        and p.sp500 = round(e.sp500, 6)
        and p.vix = round(e.vix, 6)
    ) as position_fact_inputs_match
  from expected_core_market_inputs e
)
`;
