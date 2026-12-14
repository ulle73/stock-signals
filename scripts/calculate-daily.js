import { closePool } from '../lib/db.js';
import { ensureEnvLoaded } from '../lib/env.js';
import { buildBreakout20dIndicatorRows } from '../lib/indicators/breakout-20d.js';
import { buildIbsRsiIndicatorRows } from '../lib/indicators/ibs-rsi.js';
import { buildMacdVIndicatorRows } from '../lib/indicators/macd-v.js';
import { buildPlceThresholdIndicatorRows } from '../lib/indicators/plce-threshold.js';
import { buildPriceZscoreIndicatorRows } from '../lib/indicators/price-zscore.js';
import { buildRydObvIndicatorRows } from '../lib/indicators/ryd-obv-zscore.js';
import { buildYield2y10yIndicatorRows } from '../lib/indicators/yield-2y-10y.js';
import { createFetchRunGuard } from '../lib/utils/fetch-run-guard.js';
import { calculateTickerIndicators } from '../lib/utils/rolling-indicators.js';
import {
  accumulateMarketBreadth,
  createMarketBreadthAccumulator,
  finalizeMarketBreadthRows,
} from '../lib/utils/market-breadth.js';
import { upsertMarketBreadthDaily } from '../lib/repositories/breadth.js';
import { getActiveConstituents } from '../lib/repositories/constituents.js';
import {
  getPlceShortVolumeIndicatorRows,
  getPriceHistoryForIndicators,
  upsertStockDailyIndicators,
} from '../lib/repositories/indicators.js';
import { failRunningFetchRuns, finishFetchRun, startFetchRun } from '../lib/repositories/fetch-runs.js';
import {
  getYield2y10ySourceRows,
  upsertYield2y10yIndicatorRows,
} from '../lib/repositories/yield-2y-10y-indicator.js';

const fetchRunGuard = createFetchRunGuard({
  finishRun: finishFetchRun,
  closePool,
  setExitCode(code) {
    process.exitCode = code;
  },
});

ensureEnvLoaded();
const unregisterSignalHandlers = fetchRunGuard.register(process);

function getCalculationOptions() {
  const ticker = process.env.CALCULATE_TICKER?.trim().toUpperCase() || null;
  const rawLimit = process.env.CALCULATE_TICKER_LIMIT;
  const parsedLimit = rawLimit ? Number(rawLimit) : null;
  const tickerLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : null;
  return { ticker, tickerLimit };
}

async function processTickerRows(rows, plceShortVolumeRows) {
  const baseIndicators = calculateTickerIndicators(rows);
  const rydObvIndicators = buildRydObvIndicatorRows(rows);
  const priceZscoreIndicators = buildPriceZscoreIndicatorRows(rows);
  const ibsRsiIndicators = buildIbsRsiIndicatorRows(rows);
  const macdVIndicators = buildMacdVIndicatorRows(rows);
  const breakout20dIndicators = buildBreakout20dIndicatorRows(rows);
  const plceThresholdIndicators = buildPlceThresholdIndicatorRows(rows, plceShortVolumeRows);
  const indicators = baseIndicators.map((indicatorRow, index) => ({
    ...indicatorRow,
    ...rydObvIndicators[index],
    ...priceZscoreIndicators[index],
    ...ibsRsiIndicators[index],
    ...macdVIndicators[index],
    ...breakout20dIndicators[index],
    ...plceThresholdIndicators[index],
  }));
  const inserted = await upsertStockDailyIndicators(indicators);
  return { indicators, inserted };
}

async function calculateYieldLayer(enabled) {
  if (!enabled) {
    console.log('Skipping 2Y + 10Y yield rebuild because calculation scope is limited.');
    return 0;
  }
  const sourceRows = await getYield2y10ySourceRows();
  const indicatorRows = buildYield2y10yIndicatorRows(sourceRows);
  if (!indicatorRows.length) {
    console.warn('Skipping 2Y + 10Y yield rebuild: aligned DGS2/DGS10/FEDFUNDS history is unavailable.');
    return 0;
  }
  const inserted = await upsertYield2y10yIndicatorRows(indicatorRows);
  console.log(`2Y + 10Y yield rows upserted: ${inserted}`);
  return inserted;
}

async function run() {
  await failRunningFetchRuns('calculate_daily', 'calculate:daily interrupted before completion', {
    recoveredBy: 'calculate_daily',
  });
  const fetchRunId = await startFetchRun('calculate_daily');
  fetchRunGuard.setRunId(fetchRunId);

  try {
    const options = getCalculationOptions();
    if (options.ticker) {
      console.log(`CALCULATE_TICKER=${options.ticker}; limiting indicator calculation to one ticker.`);
    } else if (options.tickerLimit) {
      console.log(`CALCULATE_TICKER_LIMIT=${options.tickerLimit}; limiting indicator calculation for local test.`);
    }

    const shouldBuildBreadth = !options.ticker && !options.tickerLimit;
    const [priceRows, plceShortVolumeRows, activeConstituents] = await Promise.all([
      getPriceHistoryForIndicators(options),
      getPlceShortVolumeIndicatorRows(),
      shouldBuildBreadth ? getActiveConstituents() : Promise.resolve([]),
    ]);
    if (!priceRows.length) throw new Error('No stock price history found for indicator calculation.');

    const activeConstituentTickers = new Set(activeConstituents.map((row) => row.ticker));
    if (shouldBuildBreadth && activeConstituentTickers.size < 480) {
      throw new Error(`Refusing to rebuild market breadth with an incomplete active S&P 500 universe (${activeConstituentTickers.size} tickers).`);
    }

    const failedTickers = [];
    let rowsCalculated = 0;
    let successfulTickers = 0;
    let attemptedTickers = 0;
    const totalTickers = new Set(priceRows.map((row) => row.ticker)).size;
    const breadthAccumulator = shouldBuildBreadth ? createMarketBreadthAccumulator() : null;
    let currentTicker = null;
    let currentRows = [];

    async function flushCurrentTicker() {
      if (!currentTicker || !currentRows.length) return;
      attemptedTickers += 1;
      try {
        if (attemptedTickers === 1 || attemptedTickers % 25 === 0 || attemptedTickers === totalTickers) {
          console.log(`Calculating indicators ${attemptedTickers}/${totalTickers}: ${currentTicker} (${currentRows.length} rows)`);
        }
        const { indicators, inserted } = await processTickerRows(currentRows, plceShortVolumeRows);
        rowsCalculated += inserted;
        successfulTickers += 1;
        if (breadthAccumulator) accumulateMarketBreadth(breadthAccumulator, indicators, activeConstituentTickers);
      } catch (error) {
        console.warn(`Failed indicator calculation for ${currentTicker}: ${error.message}`);
        failedTickers.push({ ticker: currentTicker, error: error.message });
      }
    }

    for (const row of priceRows) {
      if (currentTicker && row.ticker !== currentTicker) {
        await flushCurrentTicker();
        currentRows = [];
      }
      currentTicker = row.ticker;
      currentRows.push(row);
    }
    await flushCurrentTicker();

    let breadthRowsUpserted = 0;
    if (breadthAccumulator) {
      const breadthRows = finalizeMarketBreadthRows(breadthAccumulator);
      breadthRowsUpserted = await upsertMarketBreadthDaily(breadthRows);
      console.log(`Breadth rows upserted: ${breadthRowsUpserted}`);
    } else {
      console.log('Skipping breadth rebuild because calculation scope is limited.');
    }

    const yieldRowsUpserted = await calculateYieldLayer(shouldBuildBreadth);
    const failedItems = failedTickers.length;
    const status = failedItems > 0 ? 'partial_success' : 'success';

    await fetchRunGuard.finish(status, {
      totalItems: attemptedTickers,
      successfulItems: successfulTickers,
      failedItems,
      metadata: {
        rowsCalculated,
        breadthRowsUpserted,
        yieldRowsUpserted,
        options,
        failedTickers,
      },
    });

    console.log(`calculate:daily completed with status: ${status}`);
    console.log(`Indicators: ${successfulTickers}/${attemptedTickers} tickers succeeded.`);
    console.log(`Rows upserted: ${rowsCalculated}`);
  } catch (error) {
    await fetchRunGuard.finish('failure', {
      errorMessage: error.message,
      metadata: { stack: error.stack },
    });
    throw error;
  }
}

run()
  .catch((error) => {
    console.error('calculate:daily failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    unregisterSignalHandlers();
    await closePool();
  });
