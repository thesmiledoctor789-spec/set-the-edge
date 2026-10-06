-- Additive only. Retains every legacy daily snapshot exactly as stored.
-- Declaration/review artifact: do not execute without an approved database rollout.
CREATE TABLE IF NOT EXISTS ranking_publications (
  id text PRIMARY KEY,
  ranking_set_id text NOT NULL REFERENCES ranking_sets(id) ON DELETE RESTRICT,
  publication_date date NOT NULL,
  published_at timestamptz NOT NULL,
  source_revision integer NOT NULL CHECK (source_revision > 0),
  content_hash text NOT NULL CHECK (length(content_hash) = 64),
  tiers jsonb
);
CREATE INDEX IF NOT EXISTS ranking_publications_set_time_idx
  ON ranking_publications(ranking_set_id, published_at);
CREATE TABLE IF NOT EXISTS ranking_publication_entries (
  publication_id text NOT NULL REFERENCES ranking_publications(id) ON DELETE RESTRICT,
  canonical_player_id text NOT NULL REFERENCES canonical_players(id) ON DELETE RESTRICT,
  overall_rank integer NOT NULL CHECK (overall_rank > 0),
  positional_rank integer NOT NULL CHECK (positional_rank > 0),
  tier_id text, tier_name text, tier_color text, tier_order integer, note text,
  PRIMARY KEY(publication_id, canonical_player_id),
  CONSTRAINT ranking_publication_entries_rank_key UNIQUE(publication_id, overall_rank)
);
CREATE INDEX IF NOT EXISTS ranking_publication_entries_player_idx
  ON ranking_publication_entries(canonical_player_id, publication_id);
-- Immutability is enforced by application write paths. Managed publishing
-- reconciles the declared Drizzle tables; it does not install custom triggers.
