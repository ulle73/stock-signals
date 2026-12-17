import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const workflow = fs.readFileSync(new URL('../.github/workflows/fetch-daily.yml', import.meta.url), 'utf8');

function workflowJob(name, nextName) {
  const start = workflow.indexOf(`  ${name}:`);
  const end = workflow.indexOf(`  ${nextName}:`, start);
  return workflow.slice(start, end === -1 ? undefined : end);
}

test('daily workflow exposes and routes the refresh execution mode', () => {
  const fetchJob = workflowJob('fetch-and-calculate-daily', 'calculate-derived-signals');
  const derivedJob = workflowJob('calculate-derived-signals', 'run-daily-backtests');

  assert.match(workflow, /execution_mode: \$\{\{ steps\.check\.outputs\.execution_mode \}\}/);
  assert.match(fetchJob, /execution_mode == 'fetch_and_calculate'/);
  assert.match(derivedJob, /execution_mode == 'calculate_only'/);
  assert.doesNotMatch(derivedJob, /npm run fetch:/);
});


test('daily workflow fetches 60m data before TF Sync and keeps optional fetch from blocking the pipeline', () => {
  const fetchJob = workflowJob('fetch-and-calculate-daily', 'calculate-derived-signals');
  const derivedJob = workflowJob('calculate-derived-signals', 'run-daily-backtests');

  assert.match(fetchJob, /id: fetch_intraday_60m/);
  assert.match(fetchJob, /continue-on-error: true/);
  assert.match(fetchJob, /npm run fetch:intraday-60m/);
  assert.match(fetchJob, /intraday_60m_fetch_outcome=/);
  assert.match(derivedJob, /npm run calculate:tf-sync/);
  assert.ok(
    derivedJob.indexOf('npm run calculate:tf-sync') < derivedJob.indexOf('npm run calculate:data-quality-gates'),
    'TF Sync must run before the data-quality gate is calculated'
  );
  assert.ok(
    derivedJob.indexOf('npm run calculate:position-facts') < derivedJob.indexOf('npm run calculate:data-quality-gates'),
    'Position facts must be calculated before their freshness gate'
  );
  assert.ok(
    derivedJob.indexOf('npm run calculate:data-quality-gates') < derivedJob.indexOf('npm run calculate:position-signals'),
    'Position signals must run only after the quality gate'
  );
});
