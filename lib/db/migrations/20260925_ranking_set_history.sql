-- Additive development migration for explicitly published ranking history.
-- Existing ranking sets are intentionally not backfilled. Apply explicitly in development;
-- production schema changes remain managed by Replit Publish, never application startup.
BEGIN;

CREATE TABLE ranking_set_history (
  id text PRIMARY KEY,
  ranking_set_id text NOT NULL REFERENCES ranking_sets(id) ON DELETE CASCADE,
  publication_date date NOT NULL,
  published_at timestamptz NOT NULL,
  source_revision integer NOT NULL CONSTRAINT ranking_set_history_revision_check CHECK (source_revision > 0),
  content_hash text NOT NULL CONSTRAINT ranking_set_history_hash_check CHECK (length(content_hash) = 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ranking_set_history_set_date_key UNIQUE (ranking_set_id, publication_date)
);
CREATE INDEX ranking_set_history_set_date_idx
  ON ranking_set_history(ranking_set_id, publication_date);

CREATE TABLE ranking_set_history_entries (
  history_snapshot_id text NOT NULL REFERENCES ranking_set_history(id) ON DELETE CASCADE,
  canonical_player_id text NOT NULL REFERENCES canonical_players(id) ON DELETE RESTRICT,
  overall_rank integer NOT NULL,
  positional_rank integer NOT NULL,
  tier_id text,
  tier_name text,
  tier_color text,
  tier_order integer,
  PRIMARY KEY (history_snapshot_id, canonical_player_id),
  CONSTRAINT ranking_set_history_entries_overall_rank_key UNIQUE (history_snapshot_id, overall_rank),
  CONSTRAINT ranking_set_history_entries_rank_check CHECK (overall_rank > 0 AND positional_rank > 0),
  CONSTRAINT ranking_set_history_entries_tier_check CHECK (
    (tier_id IS NULL AND tier_name IS NULL AND tier_color IS NULL AND tier_order IS NULL)
    OR
    (tier_id IS NOT NULL AND tier_name IS NOT NULL AND tier_color IS NOT NULL AND tier_order IS NOT NULL AND tier_order >= 0)
  )
);
CREATE INDEX ranking_set_history_entries_player_idx
  ON ranking_set_history_entries(canonical_player_id, history_snapshot_id);

COMMIT;