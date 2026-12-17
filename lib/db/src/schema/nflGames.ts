import { pgTable, text, integer, timestamp, index, uniqueIndex, jsonb, primaryKey } from "drizzle-orm/pg-core";

/**
 * SHARED NFL schedule and results, one row per game.
 *
 * This is the suite's single copy of "what games exist, when they kick off,
 * and how they ended". Every tool (League Hub, the season predictor, Did It
 * Hit?, Sims) should read it through /api/shared/nfl/games instead of calling
 * a schedule provider itself.
 *
 * Team codes are the suite's canonical abbreviations (see
 * artifacts/api-server/src/lib/sharedNfl/teams.ts): WSH, JAX, LAR, LV, etc.
 */
export const nflGamesTable = pgTable(
  "nfl_games",
  {
    // `${season}-${seasonType}-${week}-${away}@${home}`, e.g. "2026-regular-15-SF@LAC"
    id: text("id").primaryKey(),
    season: integer("season").notNull(),
    // 'pre' | 'regular' | 'post'
    seasonType: text("season_type").notNull(),
    week: integer("week").notNull(),
    kickoff: timestamp("kickoff", { withTimezone: true }),
    homeTeam: text("home_team").notNull(),
    awayTeam: text("away_team").notNull(),
    // 'scheduled' | 'in_progress' | 'final' | 'postponed' | 'canceled'
    status: text("status").notNull().default("scheduled"),
    // Scores are set while a game is in progress and frozen at 'final'.
    homeScore: integer("home_score"),
    awayScore: integer("away_score"),
    // Where the row came from, and that provider's own id for the game.
    provider: text("provider").notNull().default("espn"),
    providerEventId: text("provider_event_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_nfl_games_season_week").on(table.season, table.seasonType, table.week),
    index("idx_nfl_games_kickoff").on(table.kickoff),
    uniqueIndex("uq_nfl_games_provider_event").on(table.provider, table.providerEventId),
  ],
);

export type NflGame = typeof nflGamesTable.$inferSelect;
export type InsertNflGame = typeof nflGamesTable.$inferInsert;

/**
 * SHARED season stat lines for skill players (games, yards, catches, touchdowns),
 * refreshed daily. Used to re-score market values for a league's own scoring.
 * Created at API start by artifacts/api-server/src/lib/sharedNfl/schema.ts.
 */
export const nflPlayerSeasonStatsTable = pgTable(
  "nfl_player_season_stats",
  {
    season: integer("season").notNull(),
    provider: text("provider").notNull().default("espn"),
    providerPlayerId: text("provider_player_id").notNull(),
    displayName: text("display_name").notNull(),
    position: text("position").notNull(),
    team: text("team"),
    games: integer("games").notNull().default(0),
    stats: jsonb("stats").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.season, table.provider, table.providerPlayerId] })],
);

/** League team photos (the picture a manager set for that league). Created at API start. */
export const leagueTeamPhotosTable = pgTable("league_team_photos", {
  teamId: text("team_id").primaryKey(),
  leagueId: text("league_id").notNull(),
  photoUrl: text("photo_url").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
