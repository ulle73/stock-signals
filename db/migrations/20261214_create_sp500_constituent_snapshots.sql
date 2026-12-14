-- Daily point-in-time observations of the S&P 500 constituent universe.
-- No pre-migration history is fabricated: PIT support starts with the first snapshot
-- captured after this migration is deployed.
create table if not exists sp500_constituent_snapshots (
  snapshot_date date not null,
  ticker text not null,
  source text not null default 'wikipedia',
  captured_at timestamptz not null default now(),
  primary key (snapshot_date, ticker)
);

create index if not exists idx_sp500_constituent_snapshots_ticker_date
  on sp500_constituent_snapshots (ticker, snapshot_date desc);

create index if not exists idx_sp500_constituent_snapshots_date
  on sp500_constituent_snapshots (snapshot_date desc);
