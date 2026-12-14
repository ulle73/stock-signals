import { query } from '../db.js';

const MIN_VALID_SP500_CONSTITUENTS = 480;

export function normalizeConstituentSnapshot(items) {
  if (!Array.isArray(items) || items.length < MIN_VALID_SP500_CONSTITUENTS) {
    throw new Error(
      `Refusing to reconcile S&P 500 membership from an incomplete snapshot (${Array.isArray(items) ? items.length : 0} rows; minimum ${MIN_VALID_SP500_CONSTITUENTS}).`
    );
  }

  const normalized = items.map((item) => ({
    ticker: String(item.ticker ?? '').trim().toUpperCase(),
    yahoo_ticker: String(item.yahoo_ticker ?? '').trim(),
    company_name: item.company_name ?? null,
    sector: item.sector ?? null,
    industry: item.industry ?? null,
  }));

  const tickers = normalized.map((item) => item.ticker);
  const uniqueTickers = new Set(tickers);

  if (tickers.some((ticker) => !ticker) || uniqueTickers.size !== tickers.length) {
    throw new Error('Refusing to reconcile S&P 500 membership: snapshot contains blank or duplicate tickers.');
  }

  if (normalized.some((item) => !item.yahoo_ticker)) {
    throw new Error('Refusing to reconcile S&P 500 membership: snapshot contains a ticker without a Yahoo symbol.');
  }

  return normalized;
}

export async function upsertConstituents(items) {
  const snapshot = normalizeConstituentSnapshot(items);

  const result = await query(
    `with incoming as (
       select ticker, yahoo_ticker, company_name, sector, industry
       from jsonb_to_recordset($1::jsonb) as item(
         ticker text,
         yahoo_ticker text,
         company_name text,
         sector text,
         industry text
       )
     ),
     upserted as (
       insert into sp500_constituents (
         ticker, yahoo_ticker, company_name, sector, industry,
         is_active, source, last_seen_at, updated_at
       )
       select
         ticker, yahoo_ticker, company_name, sector, industry,
         true, 'wikipedia', now(), now()
       from incoming
       on conflict (ticker) do update set
         yahoo_ticker = excluded.yahoo_ticker,
         company_name = excluded.company_name,
         sector = excluded.sector,
         industry = excluded.industry,
         is_active = true,
         source = excluded.source,
         last_seen_at = now(),
         updated_at = now()
       returning ticker
     ),
     deactivated as (
       update sp500_constituents current
       set is_active = false,
           updated_at = now()
       where current.is_active = true
         and not exists (
           select 1
           from incoming
           where incoming.ticker = current.ticker
         )
       returning current.ticker
     ),
     snapshotted as (
       insert into sp500_constituent_snapshots (
         snapshot_date, ticker, source, captured_at
       )
       select
         (now() at time zone 'America/New_York')::date,
         ticker,
         'wikipedia',
         now()
       from incoming
       on conflict (snapshot_date, ticker) do update set
         source = excluded.source,
         captured_at = now()
       returning ticker
     )
     select
       (select count(*)::int from upserted) as upserted_count,
       (select count(*)::int from deactivated) as deactivated_count,
       (select count(*)::int from snapshotted) as snapshot_count`,
    [JSON.stringify(snapshot)]
  );

  const counts = result.rows[0] ?? {};
  const upsertedCount = Number(counts.upserted_count ?? 0);
  const snapshotCount = Number(counts.snapshot_count ?? 0);

  if (upsertedCount !== snapshot.length || snapshotCount !== snapshot.length) {
    throw new Error(
      `S&P 500 membership reconciliation was incomplete (upserted ${upsertedCount}/${snapshot.length}; snapshotted ${snapshotCount}/${snapshot.length}).`
    );
  }

  console.log(
    `S&P 500 membership reconciled: ${upsertedCount} active, ${Number(counts.deactivated_count ?? 0)} deactivated, snapshot stored.`
  );

  return upsertedCount;
}

export async function getActiveConstituents() {
  const result = await query(
    `select ticker, yahoo_ticker, company_name, sector, industry
     from sp500_constituents
     where is_active = true
     order by ticker asc`
  );

  return result.rows;
}
