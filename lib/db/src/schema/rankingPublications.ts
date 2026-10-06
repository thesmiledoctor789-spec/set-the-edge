import { sql } from "drizzle-orm";
import { check, date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { canonicalPlayersTable } from "./playerIdentity";
import { rankingSetsTable } from "./rankingSets";

/** Additive successor: legacy daily history remains untouched and is read alongside these rows. */
export const rankingPublicationsTable = pgTable("ranking_publications", {
  id: text("id").primaryKey(),
  rankingSetId: text("ranking_set_id").notNull().references(() => rankingSetsTable.id, { onDelete: "restrict" }),
  publicationDate: date("publication_date", { mode: "string" }).notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
  sourceRevision: integer("source_revision").notNull(),
  contentHash: text("content_hash").notNull(),
  tiers: jsonb("tiers").$type<Array<{ id: string; name: string }>>(),
}, table => [
  index("ranking_publications_set_time_idx").on(table.rankingSetId, table.publishedAt),
  check("ranking_publications_revision_check", sql`${table.sourceRevision} > 0`),
  check("ranking_publications_hash_check", sql`length(${table.contentHash}) = 64`),
]);

export const rankingPublicationEntriesTable = pgTable("ranking_publication_entries", {
  publicationId: text("publication_id").notNull().references(() => rankingPublicationsTable.id, { onDelete: "restrict" }),
  canonicalPlayerId: text("canonical_player_id").notNull().references(() => canonicalPlayersTable.id, { onDelete: "restrict" }),
  overallRank: integer("overall_rank").notNull(),
  positionalRank: integer("positional_rank").notNull(),
  tierId: text("tier_id"),
  tierName: text("tier_name"),
  tierColor: text("tier_color"),
  tierOrder: integer("tier_order"),
  note: text("note"),
}, table => [
  primaryKey({ columns: [table.publicationId, table.canonicalPlayerId] }),
  unique("ranking_publication_entries_rank_key").on(table.publicationId, table.overallRank),
  index("ranking_publication_entries_player_idx").on(table.canonicalPlayerId, table.publicationId),
  check("ranking_publication_entries_rank_check", sql`${table.overallRank} > 0 AND ${table.positionalRank} > 0`),
]);

export const insertRankingPublicationSchema = createInsertSchema(rankingPublicationsTable);
export const insertRankingPublicationEntrySchema = createInsertSchema(rankingPublicationEntriesTable);
export type RankingPublication = typeof rankingPublicationsTable.$inferSelect;
export type RankingPublicationEntry = typeof rankingPublicationEntriesTable.$inferSelect;
