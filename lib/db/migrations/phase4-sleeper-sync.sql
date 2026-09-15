-- Phase 4 only: additive Sleeper synchronization persistence.
-- This reference assumes the Phase 3 foundation is already installed. It does
-- not recreate, truncate, or replace any Phase 3 table.

ALTER TABLE league_settings_versions
  ADD COLUMN IF NOT EXISTS material_fingerprint text;

ALTER TABLE roster_snapshots
  ADD COLUMN IF NOT EXISTS content_fingerprint text;

ALTER TABLE roster_snapshot_players
  ALTER COLUMN canonical_player_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS resolution_status text NOT NULL DEFAULT 'UNRESOLVED',
  ADD COLUMN IF NOT EXISTS resolution_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE roster_snapshot_players
   SET resolution_status = 'RESOLVED'
 WHERE canonical_player_id IS NOT NULL
   AND resolution_status = 'UNRESOLVED';

ALTER TABLE league_sync_runs
  ADD COLUMN IF NOT EXISTS season text,
  ADD COLUMN IF NOT EXISTS week integer,
  ADD COLUMN IF NOT EXISTS counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS warnings jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE league_sync_runs r
   SET season = l.season
  FROM leagues l
 WHERE l.id = r.league_id
   AND r.season IS NULL;

ALTER TABLE league_sync_runs
  ALTER COLUMN season SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS roster_snapshots_league_team_period_content_key
  ON roster_snapshots (league_id, team_id, scoring_period, content_fingerprint);
CREATE UNIQUE INDEX IF NOT EXISTS roster_snapshot_players_snapshot_provider_key
  ON roster_snapshot_players (snapshot_id, provider_player_id);

CREATE TABLE IF NOT EXISTS roster_snapshot_slots (
  id text PRIMARY KEY,
  snapshot_id text NOT NULL REFERENCES roster_snapshots(id) ON DELETE CASCADE,
  league_id text NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  team_id text NOT NULL REFERENCES league_teams(id) ON DELETE CASCADE,
  slot_index integer NOT NULL,
  provider_player_id text,
  slot_status text NOT NULL DEFAULT 'STARTER',
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT roster_snapshot_slots_snapshot_index_key
    UNIQUE (snapshot_id, slot_index)
);
ALTER TABLE roster_snapshot_slots
  ADD COLUMN IF NOT EXISTS slot_name text;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'roster_snapshot_slots_team_same_league_fk'
  ) THEN
    ALTER TABLE roster_snapshot_slots
      ADD CONSTRAINT roster_snapshot_slots_team_same_league_fk
      FOREIGN KEY (league_id, team_id) REFERENCES league_teams(league_id, id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'roster_snapshot_slots_snapshot_team_same_league_fk'
  ) THEN
    ALTER TABLE roster_snapshot_slots
      ADD CONSTRAINT roster_snapshot_slots_snapshot_team_same_league_fk
      FOREIGN KEY (snapshot_id, league_id, team_id)
      REFERENCES roster_snapshots(id, league_id, team_id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS roster_snapshot_slots_league_idx
  ON roster_snapshot_slots (league_id);

CREATE TABLE IF NOT EXISTS league_members (
  id text PRIMARY KEY,
  league_id text NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_user_id text NOT NULL,
  clerk_user_id text REFERENCES users(clerk_user_id) ON DELETE SET NULL,
  team_id text,
  display_name text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT league_members_provider_identity_key
    UNIQUE (league_id, provider, provider_user_id)
);
CREATE INDEX IF NOT EXISTS league_members_league_idx
  ON league_members (league_id);
CREATE INDEX IF NOT EXISTS league_members_clerk_idx
  ON league_members (clerk_user_id);
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'league_members_team_same_league_fk'
  ) THEN
    ALTER TABLE league_members
      ADD CONSTRAINT league_members_team_same_league_fk
      FOREIGN KEY (league_id, team_id) REFERENCES league_teams(league_id, id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS league_matchups (
  id text PRIMARY KEY,
  league_id text NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  season text NOT NULL,
  week integer NOT NULL,
  matchup_id text NOT NULL,
  team_id text REFERENCES league_teams(id) ON DELETE SET NULL,
  provider_team_id text,
  points numeric,
  custom_points numeric,
  completion_state text NOT NULL DEFAULT 'UNKNOWN',
  content_fingerprint text NOT NULL,
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT league_matchups_participant_identity_key
    UNIQUE (league_id, season, week, matchup_id, provider_team_id),
  CONSTRAINT league_matchups_content_key
    UNIQUE (
      league_id, season, week, matchup_id, provider_team_id,
      content_fingerprint
    )
);
CREATE INDEX IF NOT EXISTS league_matchups_league_week_idx
  ON league_matchups (league_id, season, week);
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'league_matchups_team_same_league_fk'
  ) THEN
    ALTER TABLE league_matchups
      ADD CONSTRAINT league_matchups_team_same_league_fk
      FOREIGN KEY (league_id, team_id) REFERENCES league_teams(league_id, id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS league_standings (
  id text PRIMARY KEY,
  league_id text NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  season text NOT NULL,
  week integer,
  team_id text REFERENCES league_teams(id) ON DELETE SET NULL,
  provider_team_id text NOT NULL,
  wins integer,
  losses integer,
  ties integer,
  points_for numeric,
  points_against numeric,
  content_fingerprint text NOT NULL,
  raw_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT league_standings_team_identity_key
    UNIQUE (league_id, season, week, provider_team_id)
);
CREATE INDEX IF NOT EXISTS league_standings_league_week_idx
  ON league_standings (league_id, season, week);
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'league_standings_team_same_league_fk'
  ) THEN
    ALTER TABLE league_standings
      ADD CONSTRAINT league_standings_team_same_league_fk
      FOREIGN KEY (league_id, team_id) REFERENCES league_teams(league_id, id);
  END IF;
END $$;
