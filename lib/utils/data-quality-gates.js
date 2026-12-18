import { countUsEquityMarketDaysBetween } from './us-market-calendar.js';

const PASS = 'pass';
const WARN = 'warn';
const BLOCK = 'block';

const FULL_COVERAGE_THRESHOLD = 1;
const CORE_COVERAGE_WARN_THRESHOLD = 0.95;
const INTRADAY_COVERAGE_PASS_THRESHOLD = 0.95;
const INTRADAY_COVERAGE_WARN_THRESHOLD = 0.8;
const EXTERNAL_SOURCE_WARN_STALE_DAYS = 1;

function toNumber(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function toCoverageRatio(observedCount, expectedCount) {
  const observed = toNumber(observedCount);
  const expected = toNumber(expectedCount);

  if (expected <= 0) {
    return null;
  }

  return observed / expected;
}

function toCoveragePercent(ratio) {
  if (ratio === null) {
    return null;
  }

  return Number((ratio * 100).toFixed(2));
}

function createGateRow({
  date,
  gate_key,
  status,
  reason_code,
  summary,
  details = {},
}) {
  return {
    date,
    gate_key,
    status,
    reason_code,
    summary,
    details,
  };
}

function getStaleMarketDays(latestDate, expectedDate) {
  if (!latestDate || !expectedDate || latestDate >= expectedDate) {
    return 0;
  }

  return countUsEquityMarketDaysBetween(latestDate, expectedDate);
}

function buildCoreFreshnessGate({
  date,
  gateKey,
  label,
  latestDate,
  expectedDate,
}) {
  if (!latestDate) {
    return createGateRow({
      date,
      gate_key: gateKey,
      status: BLOCK,
      reason_code: 'missing',
      summary: `${label} have no stored rows yet.`,
      details: {
        expected_date: expectedDate,
        latest_date: null,
        stale_by_market_days: null,
      },
    });
  }

  if (latestDate >= expectedDate) {
    return createGateRow({
      date,
      gate_key: gateKey,
      status: PASS,
      reason_code: 'current',
      summary: `${label} are current for ${expectedDate}.`,
      details: {
        expected_date: expectedDate,
        latest_date: latestDate,
        stale_by_market_days: 0,
      },
    });
  }

  const staleByMarketDays = getStaleMarketDays(latestDate, expectedDate);

  return createGateRow({
    date,
    gate_key: gateKey,
    status: BLOCK,
    reason_code: 'stale',
    summary: `${label} are stale by ${staleByMarketDays} US market day${staleByMarketDays === 1 ? '' : 's'} for expected date ${expectedDate}.`,
    details: {
      expected_date: expectedDate,
      latest_date: latestDate,
      stale_by_market_days: staleByMarketDays,
    },
  });
}

// A newly written derived row is not proof that its underlying daily inputs
// are current. Require an exact session-date match for every mandatory input.
function buildCompositeCoreFreshnessGate({ date, gateKey, label, expectedDate, inputDates, inputSources, inputsMatch }) {
  const values = Object.values(inputDates);
  const missing = Object.entries(inputDates).filter(([, value]) => !value).map(([key]) => key);
  const future = Object.entries(inputDates).filter(([, value]) => value && value > expectedDate).map(([key]) => key);
  const oldest = missing.length ? null : [...values].sort()[0];
  const base = buildCoreFreshnessGate({
    date, gateKey, label, latestDate: oldest, expectedDate,
  });
  const mismatches = Object.entries(inputDates).filter(([, value]) => value !== expectedDate).map(([key]) => key);
  const status = mismatches.length || inputsMatch !== true ? BLOCK : PASS;
  const reason = missing.length ? 'missing' : future.length ? 'future_date' : mismatches.length ? 'stale' : inputsMatch !== true ? 'input_value_mismatch' : 'current';
  return {
    ...base,
    status,
    reason_code: reason,
    summary: status === PASS ? base.summary : mismatches.length
      ? `${label} cannot pass for ${expectedDate}; mismatched inputs: ${mismatches.map((key) => key + '=' + (inputDates[key] ?? 'missing')).join(', ')}.`
      : `${label} cannot pass for ${expectedDate}; stored values do not match the selected source observations.`,
    details: { ...base.details, input_dates: inputDates, missing_inputs: missing, mismatched_inputs: mismatches,
      input_sources: inputSources, input_values_match: inputsMatch === true },
  };
}

function buildCoverageGate({
  date,
  gateKey,
  label,
  observedCount,
  expectedCount,
  passCoverageThreshold = FULL_COVERAGE_THRESHOLD,
  warnCoverageThreshold = CORE_COVERAGE_WARN_THRESHOLD,
  details = {},
}) {
  const observed = toNumber(observedCount);
  const expected = toNumber(expectedCount);
  const coverageRatio = toCoverageRatio(observed, expected);
  const coveragePercent = toCoveragePercent(coverageRatio);

  if (coverageRatio === null) {
    return createGateRow({
      date,
      gate_key: gateKey,
      status: BLOCK,
      reason_code: 'missing_expected_count',
      summary: `${label} cannot be evaluated because the expected universe size is missing.`,
      details: {
        observed_count: observed,
        expected_count: expected,
        coverage_ratio: null,
        coverage_percent: null,
        ...details,
      },
    });
  }

  let status = BLOCK;
  let reason_code = 'insufficient_coverage';

  if (coverageRatio >= passCoverageThreshold) {
    status = PASS;
    reason_code = 'full_coverage';
  } else if (coverageRatio >= warnCoverageThreshold) {
    status = WARN;
    reason_code = 'partial_coverage';
  }

  return createGateRow({
    date,
    gate_key: gateKey,
    status,
    reason_code,
    summary: `${label} are ${coveragePercent}% (${observed}/${expected}).`,
    details: {
      observed_count: observed,
      expected_count: expected,
      coverage_ratio: Number(coverageRatio.toFixed(6)),
      coverage_percent: coveragePercent,
      pass_coverage_threshold: passCoverageThreshold,
      warn_coverage_threshold: warnCoverageThreshold,
      ...details,
    },
  });
}

function buildExternalFreshnessGate({
  date,
  gateKey,
  label,
  latestDate,
  expectedDate,
  warnStaleDays = EXTERNAL_SOURCE_WARN_STALE_DAYS,
}) {
  if (!latestDate) {
    return createGateRow({
      date,
      gate_key: gateKey,
      status: BLOCK,
      reason_code: 'missing',
      summary: `${label} have no stored rows yet.`,
      details: {
        expected_date: expectedDate,
        latest_date: null,
        stale_by_market_days: null,
        warn_stale_days: warnStaleDays,
      },
    });
  }

  if (latestDate >= expectedDate) {
    return createGateRow({
      date,
      gate_key: gateKey,
      status: PASS,
      reason_code: 'current',
      summary: `${label} are current for ${expectedDate}.`,
      details: {
        expected_date: expectedDate,
        latest_date: latestDate,
        stale_by_market_days: 0,
        warn_stale_days: warnStaleDays,
      },
    });
  }

  const staleByMarketDays = getStaleMarketDays(latestDate, expectedDate);
  const isWarning = staleByMarketDays <= warnStaleDays;

  return createGateRow({
    date,
    gate_key: gateKey,
    status: isWarning ? WARN : BLOCK,
    reason_code: isWarning ? 'stale_warn' : 'stale_block',
    summary: `${label} are stale by ${staleByMarketDays} US market day${staleByMarketDays === 1 ? '' : 's'} for expected date ${expectedDate}.`,
    details: {
      expected_date: expectedDate,
      latest_date: latestDate,
      stale_by_market_days: staleByMarketDays,
      warn_stale_days: warnStaleDays,
    },
  });
}

function buildIntradayCoverageGate({
  date,
  latestSessionDate,
  expectedDate,
  observedCount,
  expectedCount,
}) {
  if (!latestSessionDate) {
    return createGateRow({
      date,
      gate_key: 'intraday_60m_coverage',
      status: BLOCK,
      reason_code: 'missing',
      summary: 'Intraday 60m coverage has no stored sessions yet.',
      details: {
        expected_date: expectedDate,
        latest_session_date: null,
        stale_by_market_days: null,
        observed_count: toNumber(observedCount),
        expected_count: toNumber(expectedCount),
        coverage_ratio: null,
        coverage_percent: null,
      },
    });
  }

  if (latestSessionDate < expectedDate) {
    const staleByMarketDays = getStaleMarketDays(latestSessionDate, expectedDate);

    return createGateRow({
      date,
      gate_key: 'intraday_60m_coverage',
      status: BLOCK,
      reason_code: 'stale',
      summary: `Intraday 60m coverage is stale by ${staleByMarketDays} US market day${staleByMarketDays === 1 ? '' : 's'} for expected date ${expectedDate}.`,
      details: {
        expected_date: expectedDate,
        latest_session_date: latestSessionDate,
        stale_by_market_days: staleByMarketDays,
        observed_count: toNumber(observedCount),
        expected_count: toNumber(expectedCount),
      },
    });
  }

  return buildCoverageGate({
    date,
    gateKey: 'intraday_60m_coverage',
    label: 'Intraday 60m coverage',
    observedCount,
    expectedCount,
    passCoverageThreshold: INTRADAY_COVERAGE_PASS_THRESHOLD,
    warnCoverageThreshold: INTRADAY_COVERAGE_WARN_THRESHOLD,
    details: {
      expected_date: expectedDate,
      latest_session_date: latestSessionDate,
    },
  });
}

function buildIvolSourceStatusGate({
  date,
  latestDate,
  totalCount,
  activeCount,
  missingAssetKeys = [],
}) {
  const total = toNumber(totalCount);
  const active = toNumber(activeCount);
  const inactive = Math.max(total - active, 0);
  const normalizedMissingAssetKeys = Array.isArray(missingAssetKeys)
    ? missingAssetKeys.filter(Boolean)
    : [];

  if (total <= 0) {
    return createGateRow({
      date,
      gate_key: 'ivol_rvol_source_status',
      status: BLOCK,
      reason_code: 'missing_snapshot',
      summary: 'IVOL/RVOL source status has no stored snapshot rows yet.',
      details: {
        latest_date: latestDate ?? null,
        total_count: total,
        active_count: active,
        inactive_count: inactive,
        missing_asset_keys: normalizedMissingAssetKeys,
      },
    });
  }

  if (active === total) {
    return createGateRow({
      date,
      gate_key: 'ivol_rvol_source_status',
      status: PASS,
      reason_code: 'all_sources_active',
      summary: `IVOL/RVOL source status is complete (${active}/${total} active).`,
      details: {
        latest_date: latestDate ?? null,
        total_count: total,
        active_count: active,
        inactive_count: inactive,
        missing_asset_keys: normalizedMissingAssetKeys,
      },
    });
  }

  if (active > 0) {
    return createGateRow({
      date,
      gate_key: 'ivol_rvol_source_status',
      status: WARN,
      reason_code: 'partial_sources_missing',
      summary: `IVOL/RVOL source status is partial (${active}/${total} active).`,
      details: {
        latest_date: latestDate ?? null,
        total_count: total,
        active_count: active,
        inactive_count: inactive,
        missing_asset_keys: normalizedMissingAssetKeys,
      },
    });
  }

  return createGateRow({
    date,
    gate_key: 'ivol_rvol_source_status',
    status: BLOCK,
    reason_code: 'no_sources_active',
    summary: `IVOL/RVOL source status is unusable (${active}/${total} active).`,
    details: {
      latest_date: latestDate ?? null,
      total_count: total,
      active_count: active,
      inactive_count: inactive,
      missing_asset_keys: normalizedMissingAssetKeys,
    },
  });
}

// This auxiliary indicator needs BOTH source series on the expected session.
function buildBarchartBreadthFreshnessGate(snapshot, expectedDate) {
  const dates = {
    R3TW: snapshot.latestR3twDate ?? null,
    MMTW: snapshot.latestMmtwDate ?? null,
  };
  const missing = Object.entries(dates).filter(([, value]) => !value).map(([key]) => key);
  const staleDays = Object.fromEntries(Object.entries(dates).map(([key, value]) => [
    key, value ? getStaleMarketDays(value, expectedDate) : null,
  ]));
  const invalid = Object.entries(dates).filter(([, value]) => value && value > expectedDate).map(([key]) => key);
  const current = Object.values(dates).every((value) => value === expectedDate);
  const maxStale = Math.max(0, ...Object.values(staleDays).filter((value) => value !== null));
  const status = current ? PASS : (missing.length || invalid.length || maxStale > 1 ? BLOCK : WARN);
  const reason = current ? 'current' : missing.length ? 'missing' : invalid.length ? 'future_date' : status === BLOCK ? 'stale_block' : 'stale_warn';
  return createGateRow({
    date: expectedDate,
    gate_key: 'barchart_breadth_freshness',
    status,
    reason_code: reason,
    summary: current
      ? `Barchart R3TW and MMTW are current for ${expectedDate}.`
      : `Barchart breadth incomplete for ${expectedDate}: R3TW ${dates.R3TW ?? 'missing'}, MMTW ${dates.MMTW ?? 'missing'}.`,
    details: { expected_date: expectedDate, latest_dates: dates, stale_by_market_days: staleDays, missing_series: missing, invalid_series: invalid },
  });
}

export function buildSignalDataQualityRows(snapshot, { expectedDate } = {}) {
  return [
    buildCoreFreshnessGate({
      date: expectedDate,
      gateKey: 'stock_daily_prices_freshness',
      label: 'Stock daily prices',
      latestDate: snapshot.latestPriceDate,
      expectedDate,
    }),
    buildCoreFreshnessGate({
      date: expectedDate,
      gateKey: 'benchmark_spy_freshness',
      label: 'Benchmark SPY prices',
      latestDate: snapshot.latestBenchmarkDate,
      expectedDate,
    }),
    buildCompositeCoreFreshnessGate({
      date: expectedDate,
      gateKey: 'market_signal_freshness',
      label: 'Market regime rows and daily inputs',
      expectedDate,
      inputSources: { sp500: snapshot.marketSpxSource ?? null, vix: snapshot.marketVixSource ?? null },
      inputsMatch: snapshot.marketSignalInputsMatch,
      inputDates: {
        regime_row: snapshot.latestMarketSignalDate ?? null,
        sp500: snapshot.latestMarketSpxDate ?? null,
        vix: snapshot.latestMarketVixDate ?? null,
      },
    }),
    buildCompositeCoreFreshnessGate({
      date: expectedDate,
      gateKey: 'position_facts_freshness',
      label: 'Position facts and daily observations',
      expectedDate,
      inputSources: { sp500: snapshot.marketSpxSource ?? null, vix: snapshot.marketVixSource ?? null },
      inputsMatch: snapshot.positionFactInputsMatch,
      inputDates: {
        position_facts_row: snapshot.latestPositionFactsDate ?? null,
        sp500_observation: snapshot.positionSpxObservationDate ?? null,
        vix_observation: snapshot.positionVixObservationDate ?? null,
      },
    }),
    buildCoreFreshnessGate({
      date: expectedDate,
      gateKey: 'relative_strength_freshness',
      label: 'Relative strength rows',
      latestDate: snapshot.latestRelativeStrengthDate,
      expectedDate,
    }),
    buildCoverageGate({
      date: expectedDate,
      gateKey: 'stock_daily_price_coverage',
      label: 'Stock daily price coverage',
      observedCount: snapshot.priceTickerCountForDate,
      expectedCount: snapshot.activeTickerCount,
      details: {
        expected_date: expectedDate,
      },
    }),
    buildCoverageGate({
      date: expectedDate,
      gateKey: 'relative_strength_coverage',
      label: 'Relative strength coverage',
      observedCount: snapshot.relativeStrengthTickerCountForDate,
      expectedCount: snapshot.activeTickerCount,
      details: {
        expected_date: expectedDate,
      },
    }),
    buildIntradayCoverageGate({
      date: expectedDate,
      latestSessionDate: snapshot.latestIntradaySessionDate,
      expectedDate,
      observedCount: snapshot.intradayTickerCountForDate,
      expectedCount: snapshot.activeTickerCount,
    }),
    buildExternalFreshnessGate({
      date: expectedDate,
      gateKey: 'occ_volume_totals_freshness',
      label: 'OCC daily volume totals',
      latestDate: snapshot.latestOccReportDate,
      expectedDate,
    }),
    buildExternalFreshnessGate({
      date: expectedDate,
      gateKey: 'finra_short_volume_freshness',
      label: 'FINRA short volume rows',
      latestDate: snapshot.latestFinraDate,
      expectedDate,
    }),
    buildExternalFreshnessGate({
      date: expectedDate,
      gateKey: 'ivol_rvol_freshness',
      label: 'IVOL/RVOL rows',
      latestDate: snapshot.latestIvolDate,
      expectedDate,
    }),
    buildBarchartBreadthFreshnessGate(snapshot, expectedDate),
    buildIvolSourceStatusGate({
      date: expectedDate,
      latestDate: snapshot.latestIvolDate,
      totalCount: snapshot.ivolTotalCount,
      activeCount: snapshot.ivolActiveCount,
      missingAssetKeys: snapshot.ivolMissingAssetKeys,
    }),
  ];
}
