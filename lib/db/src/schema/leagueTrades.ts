import { jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { leaguesTable } from "./leagueFoundation";

/**
 * The latest complete Sleeper transaction scan. A single row per league keeps
 * successful empty scans distinct from unavailable/failed scans while the raw
 * provider transaction shape remains lossless for future projections.
 */
export const leagueTradeSnapshotsTable = pgTable(
  "league_trade_snapshots",
  {
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    trades: jsonb("trades").notNull().default([]),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("league_trade_snapshots_league_idx").on(table.leagueId),
  ],
);

export type LeagueTradeSnapshot = typeof leagueTradeSnapshotsTable.$inferSelect;