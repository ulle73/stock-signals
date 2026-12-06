CREATE TABLE IF NOT EXISTS fundamental_map_runs (
  run_id text PRIMARY KEY,
  observed_at timestamptz NOT NULL,
  universe_source text NOT NULL,
  expected_count integer NOT NULL CHECK (expected_count > 0),
  status text NOT NULL CHECK (status IN ('complete','partial','blocked')),
  growth_count integer NOT NULL,
  quality_count integer NOT NULL,
  revision_count integer NOT NULL
);
CREATE TABLE IF NOT EXISTS fundamental_map_snapshots (
  run_id text NOT NULL REFERENCES fundamental_map_runs(run_id),
  ticker text NOT NULL,
  company text,
  sector text,
  market_cap double precision,
  forward_pe double precision,
  eps_current_fy double precision,
  eps_next_fy double precision,
  eps_growth_pct double precision,
  analyst_count integer,
  eps_revision_30d_pct double precision,
  eps_revision_90d_pct double precision,
  fcf_yield_pct double precision,
  roe_pct double precision,
  operating_margin_pct double precision,
  roic_pct double precision,
  quality_score double precision,
  peg_fy_proxy double precision,
  source_status text NOT NULL,
  source_error text,
  PRIMARY KEY (run_id,ticker)
);
CREATE INDEX IF NOT EXISTS fundamental_map_runs_observed_idx ON fundamental_map_runs(observed_at DESC);
CREATE INDEX IF NOT EXISTS fundamental_map_ticker_idx ON fundamental_map_snapshots(ticker,run_id);
