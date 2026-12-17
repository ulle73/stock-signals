# Barchart R3TW/MMTW Breadth Recovery — Design

## Intent

Restore daily ingestion of Barchart `$R3TW` and `$MMTW` into `external_breadth_daily`, and make stale or incomplete data visible before anyone trusts the derived crossover indicator.

The production failure is reproducible in Neon: repeated `fetch_barchart_breadth` runs return 0/2 rows, both with `Could not parse Barchart Last Price`; the latest stored pair is 2026-09-02. The current source uses plain HTTP `fetch` and parses a `currentSymbol` JSON fragment. The repository's existing manual test (`test.cjs`) instead uses Playwright and reads rendered `body.innerText()`. Barchart's quote page is client-rendered, so parsing the raw response is the wrong boundary.

## Goals

- Read the rendered Barchart quote page with the existing Playwright dependency.
- Parse the first quote-header `Last Price` associated with the requested symbol, not a later pivot-point value.
- Use one browser per run, with useful diagnostics when a page is blocked or changes shape.
- Never stamp an intraday quote as a completed daily snapshot: without an explicit valid date, only fetch after 17:30 America/New_York on a US equity market day.
- Keep Barchart auxiliary: a failed scrape must not stop the main daily market-data pipeline.
- Add a dedicated quality gate that requires both R3TW and MMTW on the expected date and flags stale or partial pairs.
- Prevent a false crossover between observations separated by missing US market sessions.

## Non-goals

- Do not replace Barchart as the chosen provider.
- Do not invent or backfill historical observations.
- Do not change the existing simultaneous-cross-above-20 buy rule.
- Do not add Discord/Telegram routing or feed this indicator into core position sizing.
- Do not change unrelated Yahoo, FRED, IVOL, or trading workflows.

## Approaches

1. **Render Barchart with Playwright (chosen).** This matches the already-tested manual approach in the repo and uses an existing dependency. It adds a Chromium install to the existing daily workflow but avoids guessing at undocumented page internals.
2. **Reverse-engineer Barchart's private quote endpoint.** Faster at runtime, but it may require session cookies/XSRF headers and is more brittle than the rendered public page.
3. **Use Barchart's paid API.** More supportable long-term, but requires a separate subscription/credential and is not necessary to restore the already-tested public-page path.

## Architecture and behavior

- `lib/sources/barchart-breadth.js` owns browser-page navigation and pure parsing of rendered page text.
- `scripts/fetch-barchart-breadth.js` launches one Chromium instance, fetches both configured symbols, stores successful rows, and records partial failures without failing the overall daily pipeline.
- A market-calendar decision skips unconfigured runs before the 17:30 ET close cutoff. An explicit `BARCHART_BREADTH_DATE` is accepted only when it equals the latest completed US equity market date; current quotes must never be backdated.
- `buildR3twMmtw20dmaBreadthIndicatorRows` only evaluates a crossover when the two observations are consecutive US equity market sessions. The first observation after a data gap becomes a new baseline, not a crossover.
- `signal_data_quality_daily` gets `r3tw_mmtw_breadth_freshness`. It passes only when both series exist for the expected date, warns for one missed market session, and blocks missing/partial or older snapshots. This gate is auxiliary and must not be added to the core position-signal input gates.
- The daily workflow installs Chromium and runs the Barchart step with `continue-on-error: true`; the gate, not a failed optional fetch step, reports data quality.

## Verification

- Unit tests cover rendered text parsing, multiple `Last Price` occurrences, malformed/blocked pages, pre-close skip, and market-session gap handling.
- Quality-gate tests cover current 2/2, partial 1/2, missing, one-session stale, and multi-session stale.
- Run the full Node test suite and production build in GitHub Actions.
- A successful CI build does not prove Barchart access from GitHub runners. The first scheduled/manual production fetch must show 2/2 series in Neon and a passing gate. Do not mark the source `user_verified` until the user compares at least one date/value with Barchart and one signal with TradingView.
