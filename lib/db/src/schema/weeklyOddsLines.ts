import {
  pgTable,
  serial,
  text,
  doublePrecision,
  integer,
  boolean,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * WEEKLY NFL betting odds from SportsGameOdds (Milestone 2 — the weekly board).
 *
 * This is a SEPARATE, properly-scoped store from `player_prop_lines`. Weekly
 * rows carry `scope = 'weekly'` and MUST NEVER enter any season-long
 * projection / consensus / ranking. Season-long data lives exclusively in
 * `player_prop_lines`; the two never mix.
 *
 * One row per
 *   (provider event ID, market key, side/selection, sportsbook, player id)
 * so the future parlay builder can reference any single event/market/selection/
 * sportsbook/odds tuple without a rebuild. Refreshed in place via upsert.
 *
 * Game-level markets (moneyline / spread / total) store `player_id = ''` and
 * `player_name = NULL`; player-prop markets carry the SGO player id + name.
 */
export const weeklyOddsLinesTable = pgTable(
  "weekly_odds_lines",
  {
    id: serial("id").primaryKey(),
    providerEventId: text("provider_event_id").notNull(), // SGO eventID
    league: text("league").notNull().default("NFL"),
    season: integer("season").notNull(),
    week: integer("week"), // NFL week number (null if undeterminable)
    weekType: text("week_type").notNull().default("regular"), // 'preseason'|'regular'|'post'
    eventStart: timestamp("event_start", { withTimezone: true }),
    homeTeam: text("home_team").notNull(), // abbreviation, e.g. "KC"
    awayTeam: text("away_team").notNull(), // abbreviation, e.g. "CIN"
    // Normalized market key. Game markets: 'moneyline'|'spread'|'total'.
    // Player props: our normalized MarketKey (e.g. 'recYds').
    marketKey: text("market_key").notNull(),
    marketScope: text("market_scope").notNull().default("weekly"),
    // 'game' for ML/spread/total; 'player_prop' for player markets.
    marketClass: text("market_class").notNull(),
    // Selection side: 'home'|'away' (ml/spread), 'over'|'under' (total/props).
    side: text("side").notNull(),
    // Player attribution (player-prop markets only).
    playerName: text("player_name"),
    providerPlayerId: text("provider_player_id").notNull().default(""), // SGO playerID or '' for game markets
    // Player prop category for grouping: passing|rushing|receiving|other|game.
    category: text("category").notNull().default("game"),
    sportsbook: text("sportsbook").notNull(), // 'betmgm'|'draftkings'|'bet365'|'fanduel'
    line: doublePrecision("line"), // spread points / total O-U line / prop line; null for moneyline
    odds: integer("odds").notNull(), // American odds
    available: boolean("available").notNull().default(true),
    lastUpdated: timestamp("last_updated", { withTimezone: true }).notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("weekly_odds_lines_unique_idx").on(
      t.providerEventId,
      t.marketKey,
      t.side,
      t.providerPlayerId,
      t.sportsbook,
    ),
    index("weekly_odds_lines_week_idx").on(t.season, t.week, t.weekType),
    index("weekly_odds_lines_event_idx").on(t.providerEventId),
  ],
);

export const insertWeeklyOddsLineSchema = createInsertSchema(
  weeklyOddsLinesTable,
).omit({ id: true, fetchedAt: true });
export type InsertWeeklyOddsLine = z.infer<typeof insertWeeklyOddsLineSchema>;
export type WeeklyOddsLine = typeof weeklyOddsLinesTable.$inferSelect;
