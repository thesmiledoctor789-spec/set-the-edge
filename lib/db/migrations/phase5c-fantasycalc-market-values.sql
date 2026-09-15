-- Phase 5C only: additive FantasyCalc market-value persistence.
-- This migration neither changes league/roster data nor overwrites historical
-- market values. It is intended for the development database through the
-- normal schema workflow; do not execute it against production manually.

CREATE TABLE IF NOT EXISTS market_value_snapshots (
  id text PRIMARY KEY,
  provider text NOT NULL,
  context_key text NOT NULL,
  season integer NOT NULL,
  provider_version text NOT NULL,
  context jsonb NOT NULL,
  content_hash text NOT NULL,
  retrieved_at timestamptz NOT NULL DEFAULT now(),
  last_observed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT market_value_snapshots_provider_context_content_key
    UNIQUE (provider, context_key, content_hash)
);
CREATE INDEX IF NOT EXISTS market_value_snapshots_context_observed_idx
  ON market_value_snapshots (provider, context_key, last_observed_at DESC);

CREATE TABLE IF NOT EXISTS market_value_snapshot_players (
  id text PRIMARY KEY,
  snapshot_id text NOT NULL REFERENCES market_value_snapshots(id) ON DELETE CASCADE,
  canonical_player_id text REFERENCES canonical_players(id) ON DELETE RESTRICT,
  provider_player_id text NOT NULL,
  market_value numeric,
  resolution_status text NOT NULL,
  resolution_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT market_value_snapshot_players_value_safe_check
    CHECK (market_value IS NULL OR (market_value >= 0 AND market_value <= 9007199254740991)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT market_value_snapshot_players_snapshot_provider_key
    UNIQUE (snapshot_id, provider_player_id)
);
CREATE INDEX IF NOT EXISTS market_value_snapshot_players_snapshot_canonical_idx
  ON market_value_snapshot_players (snapshot_id, canonical_player_id);

CREATE TABLE IF NOT EXISTS market_value_sync_runs (
  id text PRIMARY KEY,
  league_id text NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  provider text NOT NULL,
  context_key text NOT NULL,
  request_key text NOT NULL,
  season integer,
  context jsonb,
  status text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  snapshot_id text REFERENCES market_value_snapshots(id) ON DELETE RESTRICT,
  records_fetched integer,
  records_accepted integer,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  error text,
  retry_after_seconds integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Safe hardening for an already-created Phase 5C development schema.
ALTER TABLE market_value_sync_runs ADD COLUMN IF NOT EXISTS request_key text;
UPDATE market_value_sync_runs
   SET request_key = CASE
     WHEN context IS NOT NULL THEN concat_ws(':', 'fantasycalc',
       context->>'isDynasty', context->>'numQbs', context->>'numTeams',
       context->>'ppr', context->>'tep')
     ELSE 'legacy:' || context_key
   END
 WHERE request_key IS NULL;
ALTER TABLE market_value_sync_runs ALTER COLUMN request_key SET NOT NULL;
CREATE INDEX IF NOT EXISTS market_value_sync_runs_context_started_idx
  ON market_value_sync_runs (provider, request_key, started_at DESC);
CREATE INDEX IF NOT EXISTS market_value_sync_runs_request_started_idx
  ON market_value_sync_runs (provider, request_key, started_at DESC);
CREATE INDEX IF NOT EXISTS market_value_sync_runs_league_started_idx
  ON market_value_sync_runs (league_id, started_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'market_value_snapshot_players_value_safe_check'
       AND conrelid = 'market_value_snapshot_players'::regclass
  ) THEN
    ALTER TABLE market_value_snapshot_players
      ADD CONSTRAINT market_value_snapshot_players_value_safe_check
      CHECK (market_value IS NULL OR (market_value >= 0 AND market_value <= 9007199254740991));
  END IF;
END $$;