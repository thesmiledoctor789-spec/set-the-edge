-- Phase 10B: additive, latest-complete Sleeper trade snapshot.
-- Failed/incomplete provider scans never replace this retained row.
CREATE TABLE IF NOT EXISTS league_trade_snapshots (
  id text PRIMARY KEY,
  league_id text NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  trades jsonb NOT NULL DEFAULT '[]'::jsonb,
  captured_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS league_trade_snapshots_league_idx
  ON league_trade_snapshots (league_id);