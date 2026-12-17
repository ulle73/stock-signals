import { closePool } from '../lib/db.js';
import { ensureEnvLoaded } from '../lib/env.js';
import { createFetchRunGuard } from '../lib/utils/fetch-run-guard.js';
import { assertPositionSignalInputsFresh, buildPositionSignalRowsFromSources, filterPositionSignalSourcesThroughDate } from '../lib/utils/position-signals.js';
import { getPositionSignalSourceRows, upsertPositionSignals } from '../lib/repositories/position-signals.js';
import { getSignalDataQualityRows } from '../lib/repositories/signal-data-quality.js';
import { failRunningFetchRuns, finishFetchRun, startFetchRun } from '../lib/repositories/fetch-runs.js';

ensureEnvLoaded();

const fetchRunGuard = createFetchRunGuard({
  finishRun: finishFetchRun,
  closePool,
  setExitCode(code) {
    process.exitCode = code;
  },
});

const unregisterSignalHandlers = fetchRunGuard.register(process);

async function run() {
  await failRunningFetchRuns('calculate_position_signals', 'calculate:position-signals interrupted before completion', {
    recoveredBy: 'calculate_position_signals',
  });
  const fetchRunId = await startFetchRun('calculate_position_signals');
  fetchRunGuard.setRunId(fetchRunId);

  try {
    const sourceRows = await getPositionSignalSourceRows();
    const dataQualityRows = await getSignalDataQualityRows({ limit: 200 });
    const latestQualityDate = dataQualityRows.reduce(
      (latest, row) => row.date && (!latest || row.date > latest) ? row.date : latest,
      null
    );
    // Never publish position signals for a market date that has not passed its quality gates yet.
    const eligibleSourceRows = filterPositionSignalSourcesThroughDate(sourceRows, latestQualityDate);
    const inputQuality = assertPositionSignalInputsFresh({
      positionFactRows: eligibleSourceRows.positionFactRows,
      dataQualityRows,
    });
    const signalRows = buildPositionSignalRowsFromSources(eligibleSourceRows);
    const inserted = await upsertPositionSignals(signalRows);

    await fetchRunGuard.finish('success', {
      totalItems: signalRows.length,
      successfulItems: inserted,
      failedItems: 0,
      metadata: {
        positionFactsRead: sourceRows.positionFactRows.length,
        positionFactsUsed: eligibleSourceRows.positionFactRows.length,
        marketSignalsRead: sourceRows.marketSignalRows.length,
        marketSignalsUsed: eligibleSourceRows.marketSignalRows.length,
        excludedFuturePositionFactRows: sourceRows.positionFactRows.length - eligibleSourceRows.positionFactRows.length,
        positionSignalsCalculated: signalRows.length,
        positionSignalInputQuality: inputQuality,
      },
    });

    console.log(`Calculated ${signalRows.length} position signal rows.`);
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
    console.error('calculate:position-signals failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    unregisterSignalHandlers();
    await closePool();
  });
