/**
 * Creates the shared schedule table if it is missing.
 *
 * `drizzle-kit push` cannot be relied on to add it: on a database that already
 * has data it stops on unrelated differences before reaching new tables. These
 * statements only ever add (IF NOT EXISTS), match lib/db/src/schema/nflGames.ts
 * exactly, and are safe to run on every start, in development and production.
 * Reference copy: lib/db/migrations/20261217_nfl_games.sql.
 */
import { pool } from "@workspace/db";
import { logger } from "../logger.js";

export const NFL_GAMES_DDL = `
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
CREATE TABLE IF NOT EXISTS league_team_photos (
  team_id text PRIMARY KEY,
  league_id text NOT NULL,
  photo_url text NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS nfl_player_season_stats (
  season integer NOT NULL,
  provider text DEFAULT 'espn' NOT NULL,
  provider_player_id text NOT NULL,
  display_name text NOT NULL,
  position text NOT NULL,
  team text,
  games integer DEFAULT 0 NOT NULL,
  stats jsonb NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (season, provider, provider_player_id)
);
`;

let ensured: Promise<boolean> | null = null;

/** True once the table exists. A failure is logged and retried on the next call. */
export function ensureSharedNflSchema(): Promise<boolean> {
  ensured ??= pool
    .query(NFL_GAMES_DDL)
    .then(() => true)
    .catch((err) => {
      logger.error({ err }, "[shared-nfl] could not create the shared NFL tables");
      ensured = null;
      return false;
    });
  return ensured;
}
