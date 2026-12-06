# Fundamental maps v1

Independent Nasdaq-100 research layer. Not an input to risk regime, trading signals or Alpaca.
- Dashboard: /fundamental; Nasdaq-100 universe refreshed from the Wikipedia constituent table (secondary source; count and duplicates checked; official membership cross-check still required).
- Source: Yahoo Finance via yfinance (unofficial API; availability and terms must be verified for intended use).
- Growth = positive next fiscal-year consensus EPS / positive current fiscal-year consensus EPS minus one; >=3 analysts for each. This is not a rolling NTM or 2–3 year growth estimate.
- Forward P/E is the vendor's reported positive forwardPE; vendor horizon may differ from the EPS growth horizon. PEG is explicitly a one-year proxy.
- EPS revisions = vendor next fiscal-year consensus change over 30/90 days with positive current and prior baseline and >=3 analysts currently. Fiscal-year rollover and changes in analyst coverage may distort comparison.
- Quality = mean of universe midrank percentiles of annual approximate ROIC and reported operating margin. Both required; not sector-neutral. ROIC = operating income x (1 - reported effective tax rate) / average debt + equity - cash over two matching annual dates. Invalid tax or invested capital excludes the observation.
- FCF yield shown only when reported financial/quote currencies match. ROE and margin supplied by Yahoo. No missing-value imputation.
- Daily runs append immutable observations. P/E history percentile starts with 60 distinct complete observation days; 30-day arrows appear only when prior complete observations exist 25–35 days earlier.
- Complete = >=80% coverage on each map, partial = at least one map >=50%, blocked otherwise. Partial/blocked data are visibly marked, no alerts. Green is a relative screen, not proof of undervaluation.
- Separate GitHub Actions workflow runs Mon–Fri at 23:30 UTC once on main. Manual dispatch defaults to five-ticker dry-run, no DB/Discord writes. Live runs use the existing DATABASE_URL secret and optional DISCORD_SECTOR_ROTATION_WEBHOOK_URL (existing sector-rotation secret; same Discord channel).
- Complete Friday run sends 3 PNGs; other days watchlist alerts on 30-day EPS revision crossing ±10% or forward P/E changing >=15% since previous complete run within 5 days. Thresholds are provisional, not validated signals. Suppress same-day repeat notifications. A missing webhook skips delivery.
- No historical analyst estimates or index membership reconstructed using current data. Point-in-time paid data or accumulated observations required before predictive backtesting.
- CI tests calculations and charts on synthetic fixtures, plus Next build; live provider and DB integration must be smoke-tested separately.

## Manual test
Install dependencies listed in .github/workflows/fundamental-maps.yml.
```powershell
$env:FUNDAMENTAL_TICKERS="NVDA,AMD,GOOGL,META,AAPL"
python scripts/fundamental_maps.py --dry-run
python -m unittest discover -s tests -p test_fundamental_maps.py -v
```
Artifacts appear in artifacts/fundamental-maps/. On main, enable live workflow only after verifying coverage and EPS units. Reuse the existing sector-rotation Discord channel; no additional webhook or secret required. No changes to existing signals.
