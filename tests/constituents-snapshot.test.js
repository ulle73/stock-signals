import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConstituentSnapshot } from '../lib/repositories/constituents.js';

function buildSnapshot(count = 500) {
  return Array.from({ length: count }, (_, index) => ({
    ticker: `T${String(index).padStart(3, '0')}`,
    yahoo_ticker: `T${String(index).padStart(3, '0')}`,
    company_name: `Company ${index}`,
    sector: 'Technology',
    industry: 'Software',
  }));
}

test('constituent snapshot accepts a complete universe and normalizes tickers', () => {
  const snapshot = buildSnapshot();
  snapshot[0].ticker = ' aapl ';
  snapshot[0].yahoo_ticker = 'AAPL';

  const result = normalizeConstituentSnapshot(snapshot);

  assert.equal(result.length, 500);
  assert.equal(result[0].ticker, 'AAPL');
  assert.equal(result[0].yahoo_ticker, 'AAPL');
});

test('constituent snapshot rejects incomplete source responses before reconciliation', () => {
  assert.throws(
    () => normalizeConstituentSnapshot(buildSnapshot(479)),
    /incomplete snapshot/
  );
});

test('constituent snapshot rejects blank and duplicate tickers', () => {
  const blank = buildSnapshot();
  blank[0].ticker = '  ';
  assert.throws(() => normalizeConstituentSnapshot(blank), /blank or duplicate tickers/);

  const duplicate = buildSnapshot();
  duplicate[1].ticker = duplicate[0].ticker;
  assert.throws(() => normalizeConstituentSnapshot(duplicate), /blank or duplicate tickers/);
});

test('constituent snapshot rejects missing Yahoo symbols', () => {
  const snapshot = buildSnapshot();
  snapshot[0].yahoo_ticker = '';
  assert.throws(() => normalizeConstituentSnapshot(snapshot), /without a Yahoo symbol/);
});
