-- Additive development migration. Review and apply explicitly; never startup DDL.
-- Existing users, canonical identity, and immutable market snapshots are prerequisites.
BEGIN;
CREATE TABLE ranking_sets (
  id text PRIMARY KEY,
  owner_user_id text NOT NULL REFERENCES users(clerk_user_id) ON DELETE CASCADE,
  name text NOT NULL CONSTRAINT ranking_sets_name_check CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  season integer NOT NULL CONSTRAINT ranking_sets_season_check CHECK (season BETWEEN 2000 AND 2100),
  mode text NOT NULL CONSTRAINT ranking_sets_mode_check CHECK (mode IN ('DRAFT','REST_OF_SEASON','WEEKLY')),
  scoring_format text NOT NULL CONSTRAINT ranking_sets_scoring_check CHECK (scoring_format IN ('PPR','HALF_PPR','STANDARD')),
  week integer,
  revision integer NOT NULL DEFAULT 1 CONSTRAINT ranking_sets_revision_check CHECK (revision > 0),
  baseline_snapshot_id text NOT NULL REFERENCES market_value_snapshots(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ranking_sets_week_check CHECK (
    (mode = 'WEEKLY' AND week IS NOT NULL AND week BETWEEN 1 AND 18)
    OR (mode <> 'WEEKLY' AND week IS NULL)
  )
);
CREATE INDEX ranking_sets_owner_updated_idx ON ranking_sets(owner_user_id, updated_at DESC);
CREATE TABLE ranking_set_entries (
  ranking_set_id text NOT NULL REFERENCES ranking_sets(id) ON DELETE CASCADE,
  canonical_player_id text NOT NULL REFERENCES canonical_players(id) ON DELETE RESTRICT,
  rank integer NOT NULL CONSTRAINT ranking_set_entries_rank_check CHECK (rank > 0),
  tier_id text,
  note text,
  PRIMARY KEY (ranking_set_id, canonical_player_id),
  CONSTRAINT ranking_set_entries_rank_key UNIQUE (ranking_set_id, rank)
);
COMMIT;