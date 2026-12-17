-- Shared NFL schedule and results (lib/db/src/schema/nflGames.ts).
-- Additive and safe to run more than once. The API runs the same statements at
-- startup (artifacts/api-server/src/lib/sharedNfl/schema.ts), so this file is
-- the reference copy and a manual fallback.
CREATE TABLE IF NOT EXISTS nfl_games (
  id text PRIMARY KEY NOT NULL,
  season integer NOT NULL,
  season_type text NOT NULL,
  week integer NOT NULL,
  kickoff timestamp with time zone,
  home_team text NOT NULL,
  away_team text NOT NULL,
  status text DEFAULT 'scheduled' NOT NULL,
  home_score integer,
  away_score integer,
  provider text DEFAULT 'espn' NOT NULL,
  provider_event_id text,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nfl_games_season_week ON nfl_games USING btree (season, season_type, week);
CREATE INDEX IF NOT EXISTS idx_nfl_games_kickoff ON nfl_games USING btree (kickoff);
CREATE UNIQUE INDEX IF NOT EXISTS uq_nfl_games_provider_event ON nfl_games USING btree (provider, provider_event_id);
