import {
  pgTable,
  serial,
  text,
  doublePrecision,
  integer,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Cached NFL season win-total odds fetched from The Odds API.
 * One row per (team, sportsbook); refreshed in place (upsert) hourly.
 */
export const seasonWinOddsTable = pgTable(
  "season_win_odds",
  {
    id: serial("id").primaryKey(),
    team: text("team").notNull(), // full team name, e.g. "Kansas City Chiefs"
    sportsbook: text("sportsbook").notNull(), // display title, e.g. "DraftKings"
    line: doublePrecision("line").notNull(), // e.g. 10.5
    overOdds: integer("over_odds"), // American odds, e.g. -110
    underOdds: integer("under_odds"),
    lastUpdated: timestamp("last_updated", { withTimezone: true }).notNull(), // bookmaker's last_update from the API
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("season_win_odds_team_book_idx").on(t.team, t.sportsbook)],
);

export const insertSeasonWinOddsSchema = createInsertSchema(
  seasonWinOddsTable,
).omit({ id: true, fetchedAt: true });
export type InsertSeasonWinOdds = z.infer<typeof insertSeasonWinOddsSchema>;
export type SeasonWinOdds = typeof seasonWinOddsTable.$inferSelect;
