import {
  boolean,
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
 * Cached NFL season-long player-prop lines (over/under) from a sportsbook
 * provider (SportsGameOdds / The Odds API), the BettingPros aggregator, a
 * compiled seed set, or an admin CSV upload.
 * One row per (season, scope, player_key, market, sportsbook, SOURCE); refreshed
 * in place (upsert). `source` is part of the uniqueness key so different source
 * tiers can COEXIST for the same player/market/book and selectSourceTier can
 * pick the highest-precedence one — a BettingPros upsert must never overwrite an
 * SGO row. `player_key` is a normalized canonical key so lines survive even when
 * a raw name cannot be matched to the canonical player list.
 */
export const playerPropLinesTable = pgTable(
  "player_prop_lines",
  {
    id: serial("id").primaryKey(),
    season: integer("season").notNull(),
    // 'season' for season-long props; per-week / per-event scopes reserved.
    scope: text("scope").notNull().default("season"),
    week: integer("week"), // null for season-long
    eventId: text("event_id"), // null for season-long; for future per-event props
    playerRawName: text("player_raw_name").notNull(), // name exactly as the book listed it
    // Provider's own player identifier when available (e.g. SportsGameOdds
    // playerID "JOSH_ALLEN_1_NFL"). Nullable: seed/admin/legacy rows have none.
    providerPlayerId: text("provider_player_id"),
    playerKey: text("player_key").notNull(), // normalized "name|team|pos" canonical key
    displayName: text("display_name").notNull(), // canonical display name (or raw when unmatched)
    position: text("position"), // QB | RB | WR | TE (null when unmatched)
    nflTeam: text("nfl_team"), // team abbreviation (null when unmatched)
    market: text("market").notNull(), // normalized market key, e.g. "rushYds"
    sportsbook: text("sportsbook").notNull(), // display title, e.g. "DraftKings"
    line: doublePrecision("line").notNull(),
    overOdds: integer("over_odds"), // American odds
    underOdds: integer("under_odds"),
    source: text("source").notNull(), // 'sportsgameodds' | 'odds_api' | 'bettingpros' | 'seed' | 'admin_upload'
    lastUpdated: timestamp("last_updated", { withTimezone: true }).notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("player_prop_lines_unique_idx").on(
      t.season,
      t.scope,
      t.playerKey,
      t.market,
      t.sportsbook,
      t.source,
    ),
  ],
);

export const insertPlayerPropLineSchema = createInsertSchema(
  playerPropLinesTable,
).omit({ id: true, fetchedAt: true });
export type InsertPlayerPropLine = z.infer<typeof insertPlayerPropLineSchema>;
export type PlayerPropLine = typeof playerPropLinesTable.$inferSelect;

/**
 * Complete-snapshot coverage for authoritative provider reads.
 *
 * A row means the provider completed a full refresh and explicitly covered this
 * canonical player/market at `snapshot_at`. `available=false` is meaningful:
 * lower-tier seed/import rows must not fill that market. The refresh replaces
 * this source's entire coverage set in the same transaction as its line rows.
 */
export const playerPropProviderCoverageTable = pgTable(
  "player_prop_provider_coverage",
  {
    id: serial("id").primaryKey(),
    season: integer("season").notNull(),
    scope: text("scope").notNull().default("season"),
    source: text("source").notNull(),
    playerKey: text("player_key").notNull(),
    market: text("market").notNull(),
    available: boolean("available").notNull(),
    snapshotAt: timestamp("snapshot_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("player_prop_provider_coverage_unique_idx").on(
      t.season,
      t.scope,
      t.source,
      t.playerKey,
      t.market,
    ),
  ],
);

export const insertPlayerPropProviderCoverageSchema = createInsertSchema(
  playerPropProviderCoverageTable,
).omit({ id: true });
export type InsertPlayerPropProviderCoverage = z.infer<
  typeof insertPlayerPropProviderCoverageSchema
>;
export type PlayerPropProviderCoverage =
  typeof playerPropProviderCoverageTable.$inferSelect;

/**
 * Rows we received from a provider/upload but could not match to a canonical
 * player. Recorded so unmatched data is never silently discarded (the raw
 * line is still stored in player_prop_lines with a raw-derived player_key).
 */
export const playerPropUnmatchedTable = pgTable("player_prop_unmatched", {
  id: serial("id").primaryKey(),
  rawName: text("raw_name").notNull(),
  sportsbook: text("sportsbook").notNull(),
  market: text("market").notNull(),
  season: integer("season").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const insertPlayerPropUnmatchedSchema = createInsertSchema(
  playerPropUnmatchedTable,
).omit({ id: true, createdAt: true });
export type InsertPlayerPropUnmatched = z.infer<
  typeof insertPlayerPropUnmatchedSchema
>;
export type PlayerPropUnmatched = typeof playerPropUnmatchedTable.$inferSelect;
