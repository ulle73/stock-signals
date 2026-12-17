# Barchart R3TW/MMTW Breadth Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore the Barchart daily R3TW/MMTW feed and prevent stale or gapped data from producing trusted crossover signals.

**Architecture:** Use Playwright to read the rendered public quote pages, preserve the existing Neon tables and upsert path, and add an auxiliary freshness gate. Crossover evaluation resets after missing US market sessions.

**Tech Stack:** Node.js 22, Playwright (already in dependencies), GitHub Actions, Neon Postgres.

**Spec:** `docs/superpowers/specs/2026-12-18-barchart-breadth-recovery-design.md`

## Global Constraints

- Use Barchart `$R3TW` and `$MMTW` as the existing configured sources.
- Do not change the simultaneous cross-above-20 rule.
- Do not backfill or invent historical observations.
- Do not let an optional Barchart fetch failure stop core daily data calculations.
- Only snapshot after 17:30 America/New_York on a US equity market day.
- Keep the new gate auxiliary; do not add it to required position-signal gates.
- Never label this source user-verified until the user performs the documented comparison.

## Review Focus

- Barchart returns a bot-check/error page with HTTP 200: parser must reject it and log a short body excerpt.
- The page contains multiple `Last Price` labels: parser must use the quote-header value associated with the requested symbol.
- A push/manual run starts before the US close: it must skip instead of storing an intraday value as the daily close.
- Only one of R3TW/MMTW is present for the expected date: the quality gate must block the pair.
- The first restored observation follows a multi-month gap: it must not create a crossover against the September observation.

---

### Task 1: Restore rendered Barchart ingestion

**Files:**
- Modify: `lib/sources/barchart-breadth.js`
- Modify: `scripts/fetch-barchart-breadth.js`
- Modify: `.github/workflows/fetch-daily.yml`
- Create: `lib/utils/barchart-breadth.js`
- Create: `tests/barchart-breadth.test.js`
- Modify: `tests/r3tw-mmtw-20dma-breadth-barchart.test.js`

**Interfaces:**
- `parseBarchartBreadthPage({ seriesKey, symbol, sourceUrl, snapshotDate, pageText })` returns the existing external-breadth row shape.
- `fetchBarchartBreadthSeries({ seriesKey, symbol, sourceUrl, snapshotDate, browser })` reads a rendered quote page and returns that row.
- `getBarchartSnapshotDecision({ now, configuredDate })` returns `{ snapshotDate, shouldFetch, reason }`.

- [ ] **Step 1: Write failing parser tests** for the quote-header price, split-line price, second/later Last Price, wrong-symbol page, non-numeric/blocked page, and values outside 0–100.
- [ ] **Step 2: Run the focused tests** with `node --test tests/r3tw-mmtw-20dma-breadth-barchart.test.js tests/barchart-breadth.test.js`; confirm failures are caused by the missing rendered-page contract.
- [ ] **Step 3: Implement Playwright navigation and rendered-text parsing.** Launch one browser in the fetch script, close each page, wait for the requested symbol and a numeric quote-header Last Price, and include status/title/short body excerpt in failures.
- [ ] **Step 4: Add snapshot-date decision tests** for pre-close, after-close, weekend/holiday, and invalid/backdated override; implement using `getExpectedLatestUsEquityMarketDate`.
- [ ] **Step 5: Install Chromium in the daily workflow** and make both browser installation and the optional Barchart fetch non-blocking for the main daily job. Add the Barchart source/script paths to the workflow push filter.
- [ ] **Step 6: Run focused tests** and inspect the output.

### Task 2: Prevent crossover across missing sessions

**Files:**
- Modify: `lib/indicators/r3tw-mmtw-20dma-breadth-barchart.js`
- Modify: `tests/r3tw-mmtw-20dma-breadth-barchart.test.js`

**Interfaces:**
- Keep `buildR3twMmtw20dmaBreadthIndicatorRows(rows)` unchanged.
- Use `countUsEquityMarketDaysBetween(previous.date, row.date)` to decide whether a prior observation is a valid previous session.

- [ ] **Step 1: Write a failing test** where both series are below 20 on 2026-09-02 and above 20 on 2026-12-17; assert the first post-gap row does not signal, then assert a genuine cross on consecutive sessions still signals.
- [ ] **Step 2: Run the focused indicator test** and confirm the gap case fails before implementation.
- [ ] **Step 3: Implement consecutive-session crossover checks**; after a gap, treat the current row as a new baseline.
- [ ] **Step 4: Run the focused indicator test** and confirm the gap case passes.

### Task 3: Add the R3TW/MMTW quality gate

**Files:**
- Modify: `lib/repositories/signal-data-quality.js`
- Modify: `lib/utils/data-quality-gates.js`
- Modify: `scripts/calculate-data-quality-gates.js` only if snapshot metadata needs extending
- Modify: `tests/signal-data-quality-upserts.test.js`
- Modify: `tests/data-quality-gates.test.js`

**Interfaces:**
- Snapshot fields: `latestR3twMmtwBreadthDate`, `r3twMmtwBreadthSeriesCountForDate`, `r3twMmtwBreadthMissingSeriesKeys`.
- Gate key: `r3tw_mmtw_breadth_freshness`.
- A complete pair means exactly two distinct configured series keys exist for the expected date.

- [ ] **Step 1: Write failing tests** for current 2/2, partial 1/2, missing, one-session stale, and multi-session stale cases; update existing all-pass fixtures to include a current 2/2 pair.
- [ ] **Step 2: Run focused quality-gate tests** and confirm the new cases fail for the missing gate/fields.
- [ ] **Step 3: Extend the source snapshot SQL** to return the latest date containing both series, the expected-date series count, and missing series keys.
- [ ] **Step 4: Implement the auxiliary gate.** Pass only for a complete expected-date pair; warn for one market session stale; block missing, partial, or older data. Do not add it to core position-signal required gates.
- [ ] **Step 5: Run focused quality-gate and repository tests.**

### Task 4: Documentation and full verification

**Files:**
- Modify: `docs/indicators/r3tw-mmtw-20dma-breadth-barchart.md`
- Modify: `README.md`

- [ ] **Step 1: Document Playwright rendering, the 17:30 ET cutoff, the new quality gate, and the no-crossover-across-gaps rule.** Keep Barchart/TradingView verification status partial.
- [ ] **Step 2: Run the full test suite** with `node --test`.
- [ ] **Step 3: Run the production build** with `npm run build`.
- [ ] **Step 4: Review the complete branch diff** for scope, schema compatibility, and accidental changes to core signals.
- [ ] **Step 5: Open a PR** and report that live Barchart/Neon verification remains outstanding until a targeted production fetch confirms 2/2.

