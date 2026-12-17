# Stock Signals: data quality and research evidence

## Scope

This change set hardens the existing system without changing indicator definitions, thresholds, portfolio weights, capital allocation, or Discord routing.

## P0: operational and analytical correctness

- Yahoo daily and intraday requests retry HTTP 429 and transient 5xx responses. Numeric or HTTP-date `Retry-After` values are honored; exponential backoff is bounded. The daily constituent fetch defaults to two concurrent Yahoo requests instead of five. If retries are exhausted, the existing circuit breaker still stops the batch rather than pretending coverage is complete.
- Position facts now have an explicit freshness gate. The daily workflow calculates position facts before the data-quality snapshot. Position signals refuse to recalculate unless stock prices, SPY benchmark, market regime, and position facts all have current PASS gates for the same date.
- The generic long/cash backtest engine rejects unsupported rule sources. Markov basket strategies are not supported by that engine; they must not be recorded as successful zero-exposure runs. Their dedicated Markov study remains the appropriate path.
- The dedicated Markov study uses split-adjusted opening prices and a SPY benchmark from `benchmark_daily_prices`. SPY is excluded from the constituent equal-weight comparison.
- Sortino now uses downside deviation relative to a zero daily minimum acceptable return, with all observations in the denominator.

## P1: evidence quality for signal research

- Forward-return studies report the event sample alongside an unconditional same-horizon baseline.
- Each event win rate includes a 95% Wilson interval.
- Studies report excess average return and excess win rate versus baseline.
- An optional `outOfSampleStartDate` separates in-sample and out-of-sample event statistics by signal date.
- Studies warn when overlapping event windows are enabled or no explicit out-of-sample split is configured.
- `studies/examples/market-regime-forward-oos.json` provides a chronological SPY market-regime study configuration.

## Known limitations deliberately not hidden

- Historical S&P 500 membership snapshots are not yet sufficient for point-in-time backtests. Existing strategies remain marked `point_in_time_supported = false`; these results are exploratory, not qualified evidence for live allocation changes.
- Wilson intervals assume independent observations. Disabling overlapping events reduces dependence, but does not make market observations fully independent.
- The generic backtest engine still does not simulate Markov constituent baskets. Those strategies are now explicitly rejected by that engine rather than silently reported as zero-return successes.
- No production database migration or live signal-threshold change is included.

## Validation

The new GitHub Actions workflow runs the focused regression tests for retry handling, quality gates, position signals, backtest math, Markov study pricing, and forward-return study statistics.
