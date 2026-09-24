import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, primaryKey, text, timestamp, unique } from "drizzle-orm/pg-core";
import { canonicalPlayersTable } from "./playerIdentity";
import { rankingSetsTable } from "./rankingSets";

export const rankingSetHistoryTable = pgTable("ranking_set_history", {
  id: text("id").primaryKey(),
  rankingSetId: text("ranking_set_id").notNull().references(() => rankingSetsTable.id, { onDelete: "cascade" }),
  publicationDate: date("publication_date", { mode: "string" }).notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
  sourceRevision: integer("source_revision").notNull(),
  contentHash: text("content_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  unique("ranking_set_history_set_date_key").on(table.rankingSetId, table.publicationDate),
  index("ranking_set_history_set_date_idx").on(table.rankingSetId, table.publicationDate),
  check("ranking_set_history_revision_check", sql`${table.sourceRevision} > 0`),
  check("ranking_set_history_hash_check", sql`length(${table.contentHash}) = 64`),
]);

export const rankingSetHistoryEntriesTable = pgTable("ranking_set_history_entries", {
  historySnapshotId: text("history_snapshot_id").notNull().references(() => rankingSetHistoryTable.id, { onDelete: "cascade" }),
  canonicalPlayerId: text("canonical_player_id").notNull().references(() => canonicalPlayersTable.id, { onDelete: "restrict" }),
  overallRank: integer("overall_rank").notNull(),
  positionalRank: integer("positional_rank").notNull(),
  tierId: text("tier_id"),
  tierName: text("tier_name"),
  tierColor: text("tier_color"),
  tierOrder: integer("tier_order"),
}, table => [
  primaryKey({ columns: [table.historySnapshotId, table.canonicalPlayerId] }),
  unique("ranking_set_history_entries_overall_rank_key").on(table.historySnapshotId, table.overallRank),
  index("ranking_set_history_entries_player_idx").on(table.canonicalPlayerId, table.historySnapshotId),
  check("ranking_set_history_entries_rank_check", sql`${table.overallRank} > 0 AND ${table.positionalRank} > 0`),
  check("ranking_set_history_entries_tier_check", sql`(
    ${table.tierId} IS NULL AND ${table.tierName} IS NULL AND ${table.tierColor} IS NULL AND ${table.tierOrder} IS NULL
  ) OR (
    ${table.tierId} IS NOT NULL AND ${table.tierName} IS NOT NULL AND ${table.tierColor} IS NOT NULL AND ${table.tierOrder} IS NOT NULL AND ${table.tierOrder} >= 0
  )`),
]);

export type RankingSetHistorySnapshot = typeof rankingSetHistoryTable.$inferSelect;
export type RankingSetHistoryEntry = typeof rankingSetHistoryEntriesTable.$inferSelect;