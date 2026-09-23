import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique } from "drizzle-orm/pg-core";
import { usersTable } from "./appTables";
import { canonicalPlayersTable } from "./playerIdentity";
import { marketValueSnapshotsTable } from "./marketValues";

export const rankingSetsTable = pgTable("ranking_sets", {
  id: text("id").primaryKey(),
  ownerUserId: text("owner_user_id").notNull().references(() => usersTable.clerkUserId, { onDelete: "cascade" }),
  name: text("name").notNull(),
  season: integer("season").notNull(),
  mode: text("mode").notNull(),
  scoringFormat: text("scoring_format").notNull(),
  week: integer("week"),
  revision: integer("revision").notNull().default(1),
  tiers: jsonb("tiers").$type<Array<{ id: string; name: string }>>(),
  baselineSnapshotId: text("baseline_snapshot_id").notNull().references(() => marketValueSnapshotsTable.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  index("ranking_sets_owner_updated_idx").on(t.ownerUserId, t.updatedAt.desc()),
  check("ranking_sets_name_check", sql`length(btrim(${t.name})) BETWEEN 1 AND 120`),
  check("ranking_sets_season_check", sql`${t.season} BETWEEN 2000 AND 2100`),
  check("ranking_sets_revision_check", sql`${t.revision} > 0`),
  check("ranking_sets_mode_check", sql`${t.mode} IN ('DRAFT','REST_OF_SEASON','WEEKLY')`),
  check("ranking_sets_scoring_check", sql`${t.scoringFormat} IN ('PPR','HALF_PPR','STANDARD')`),
  check("ranking_sets_week_check", sql`(${t.mode} = 'WEEKLY' AND ${t.week} IS NOT NULL AND ${t.week} BETWEEN 1 AND 18) OR (${t.mode} <> 'WEEKLY' AND ${t.week} IS NULL)`),
]);

export const rankingSetEntriesTable = pgTable("ranking_set_entries", {
  rankingSetId: text("ranking_set_id").notNull().references(() => rankingSetsTable.id, { onDelete: "cascade" }),
  canonicalPlayerId: text("canonical_player_id").notNull().references(() => canonicalPlayersTable.id, { onDelete: "restrict" }),
  rank: integer("rank").notNull(),
  tierId: text("tier_id"),
  note: text("note"),
}, t => [
  primaryKey({ columns: [t.rankingSetId, t.canonicalPlayerId] }),
  unique("ranking_set_entries_rank_key").on(t.rankingSetId, t.rank),
  check("ranking_set_entries_rank_check", sql`${t.rank} > 0`),
]);

export type RankingSet = typeof rankingSetsTable.$inferSelect;
export type RankingSetEntry = typeof rankingSetEntriesTable.$inferSelect;