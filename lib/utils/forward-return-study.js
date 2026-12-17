import { evaluateConditionSet } from './dynamic-condition-engine.js';

function round(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
function calculateReturnPct(entryPrice, exitPrice) {
  if (!Number.isFinite(entryPrice) || !Number.isFinite(exitPrice) || entryPrice === 0) return null;
  return ((exitPrice / entryPrice) - 1) * 100;
}
function average(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middleIndex = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middleIndex] : (sorted[middleIndex - 1] + sorted[middleIndex]) / 2;
}
function wilsonInterval(wins, sampleCount, z = 1.96) {
  if (!sampleCount) return { lower_pct: null, upper_pct: null };
  const observedRate = wins / sampleCount;
  const zSquared = z ** 2;
  const denominator = 1 + (zSquared / sampleCount);
  const center = (observedRate + (zSquared / (2 * sampleCount))) / denominator;
  const margin = (
    z * Math.sqrt(
      (observedRate * (1 - observedRate) / sampleCount)
      + (zSquared / (4 * sampleCount ** 2))
    )
  ) / denominator;
  return {
    lower_pct: round(Math.max(0, center - margin) * 100),
    upper_pct: round(Math.min(1, center + margin) * 100),
  };
}
function summarizeSamples(samples, { includeConfidenceInterval = true } = {}) {
  const wins = samples.filter((value) => value > 0).length;
  return {
    sample_count: samples.length,
    avg_return_pct: round(average(samples)),
    median_return_pct: round(median(samples)),
    win_rate_pct: round(samples.length ? (wins / samples.length) * 100 : null),
    win_rate_ci_95: includeConfidenceInterval ? wilsonInterval(wins, samples.length) : null,
  };
}
function summarizeHorizon(horizonDays, eventSamples, baselineSamples, outOfSampleStartDate) {
  const eventReturns = eventSamples.map((sample) => sample.return_pct);
  const eventSummary = summarizeSamples(eventReturns);
  const baselineSummary = summarizeSamples(baselineSamples, { includeConfidenceInterval: false });
  const inSampleReturns = outOfSampleStartDate
    ? eventSamples.filter((sample) => sample.signal_date < outOfSampleStartDate).map((sample) => sample.return_pct)
    : null;
  const outOfSampleReturns = outOfSampleStartDate
    ? eventSamples.filter((sample) => sample.signal_date >= outOfSampleStartDate).map((sample) => sample.return_pct)
    : null;
  return {
    horizon_days: horizonDays,
    ...eventSummary,
    best_return_pct: round(eventReturns.length ? Math.max(...eventReturns) : null),
    worst_return_pct: round(eventReturns.length ? Math.min(...eventReturns) : null),
    baseline: baselineSummary,
    excess_avg_return_pct: eventSummary.avg_return_pct === null || baselineSummary.avg_return_pct === null
      ? null
      : round(eventSummary.avg_return_pct - baselineSummary.avg_return_pct),
    excess_win_rate_pct: eventSummary.win_rate_pct === null || baselineSummary.win_rate_pct === null
      ? null
      : round(eventSummary.win_rate_pct - baselineSummary.win_rate_pct),
    in_sample: inSampleReturns === null ? null : summarizeSamples(inSampleReturns),
    out_of_sample: outOfSampleReturns === null ? null : summarizeSamples(outOfSampleReturns),
  };
}
function pickBestHorizon(horizons, fieldName, higherIsBetter = true) {
  const candidates = horizons.filter((row) => row.sample_count > 0 && row[fieldName] !== null && row[fieldName] !== undefined);
  if (!candidates.length) return null;
  return candidates.reduce((best, row) => {
    if (!best) return row;
    return higherIsBetter
      ? row[fieldName] > best[fieldName] ? row : best
      : row[fieldName] < best[fieldName] ? row : best;
  }, null);
}
function buildBestHorizonSummary(horizons) {
  const bestAvg = pickBestHorizon(horizons, 'avg_return_pct');
  const bestMedian = pickBestHorizon(horizons, 'median_return_pct');
  const bestWinRate = pickBestHorizon(horizons, 'win_rate_pct');
  const worstAvg = pickBestHorizon(horizons, 'avg_return_pct', false);
  return {
    best_avg_return_horizon_days: bestAvg?.horizon_days ?? null,
    best_avg_return_pct: bestAvg?.avg_return_pct ?? null,
    best_median_return_horizon_days: bestMedian?.horizon_days ?? null,
    best_median_return_pct: bestMedian?.median_return_pct ?? null,
    best_win_rate_horizon_days: bestWinRate?.horizon_days ?? null,
    best_win_rate_pct: bestWinRate?.win_rate_pct ?? null,
    worst_avg_return_horizon_days: worstAvg?.horizon_days ?? null,
    worst_avg_return_pct: worstAvg?.avg_return_pct ?? null,
  };
}
function isForwardEvent({ index, bars, config, registry }) {
  const currentBar = bars[index];
  const previousBar = index > 0 ? bars[index - 1] : null;
  const currentMatch = evaluateConditionSet({
    conditions: config.conditions,
    conditionMode: config.conditionMode ?? 'ALL',
    currentBar,
    previousBar,
    registry,
  });
  if (!currentMatch) return false;
  if ((config.eventMode ?? 'signal_start') === 'every_match') return true;
  if (!previousBar) return false;
  const previousMatch = evaluateConditionSet({
    conditions: config.conditions,
    conditionMode: config.conditionMode ?? 'ALL',
    currentBar: previousBar,
    previousBar: index > 1 ? bars[index - 2] : null,
    registry,
  });
  return !previousMatch;
}
function shouldSkipForSpacing(index, lastAcceptedSignalIndex, minBarsBetweenEvents) {
  if (lastAcceptedSignalIndex === null || minBarsBetweenEvents <= 0) return false;
  return index - lastAcceptedSignalIndex < minBarsBetweenEvents;
}
function buildBaselineSamples(bars, entryDelayBars, horizonDays) {
  const samples = [];
  for (let entryIndex = entryDelayBars; entryIndex + horizonDays < bars.length; entryIndex += 1) {
    const returnPct = calculateReturnPct(bars[entryIndex].price, bars[entryIndex + horizonDays].price);
    if (returnPct !== null) samples.push(returnPct);
  }
  return samples;
}
export function runForwardReturnStudy(config, { bars, registry }) {
  const events = [];
  const horizonSamples = new Map();
  const entryDelayBars = config.entryDelayBars ?? 1;
  const minBarsBetweenEvents = config.allowOverlappingEvents === false
    ? config.maxHorizonDays + entryDelayBars
    : config.minBarsBetweenEvents ?? 0;
  let lastAcceptedSignalIndex = null;
  for (let horizon = 1; horizon <= config.maxHorizonDays; horizon += 1) horizonSamples.set(horizon, []);
  for (let index = 0; index < bars.length; index += 1) {
    if (!isForwardEvent({ index, bars, config, registry })) continue;
    if (shouldSkipForSpacing(index, lastAcceptedSignalIndex, minBarsBetweenEvents)) continue;
    const signalBar = bars[index];
    const entryIndex = index + entryDelayBars;
    const entryBar = bars[entryIndex];
    if (!entryBar) continue;
    lastAcceptedSignalIndex = index;
    events.push({
      signal_date: signalBar.date,
      signal_price: round(signalBar.price),
      entry_date: entryBar.date,
      entry_price: round(entryBar.price),
    });
    for (let horizon = 1; horizon <= config.maxHorizonDays; horizon += 1) {
      const futureBar = bars[entryIndex + horizon];
      if (!futureBar) continue;
      const returnPct = calculateReturnPct(entryBar.price, futureBar.price);
      if (returnPct === null) continue;
      horizonSamples.get(horizon).push({ signal_date: signalBar.date, return_pct: returnPct });
    }
  }
  const horizons = Array.from(horizonSamples.entries()).map(([horizonDays, samples]) =>
    summarizeHorizon(
      horizonDays,
      samples,
      buildBaselineSamples(bars, entryDelayBars, horizonDays),
      config.outOfSampleStartDate ?? null
    )
  );
  const warnings = [];
  if (config.allowOverlappingEvents !== false) {
    warnings.push('Overlapping event windows may reduce the effective sample size; Wilson intervals assume independent observations.');
  }
  if (!config.outOfSampleStartDate) {
    warnings.push('No explicit out-of-sample split is configured; treat results as exploratory.');
  }
  warnings.push('The best-horizon summary scans all tested horizons and is exploratory; do not use it to select a live holding period.');
  return {
    name: config.name,
    studyType: 'forward_horizon',
    returnInstrument: config.returnInstrument,
    signalInstrument: config.signalInstrument ?? config.returnInstrument,
    conditionMode: config.conditionMode ?? 'ALL',
    eventMode: config.eventMode ?? 'signal_start',
    entryDelayBars,
    minBarsBetweenEvents,
    allowOverlappingEvents: config.allowOverlappingEvents ?? true,
    outOfSampleStartDate: config.outOfSampleStartDate ?? null,
    confidenceIntervalMethod: 'wilson_95',
    eventCount: events.length,
    events,
    summary: buildBestHorizonSummary(horizons),
    horizons,
    warnings,
  };
}
