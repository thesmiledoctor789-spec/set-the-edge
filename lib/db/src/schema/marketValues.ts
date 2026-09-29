import {
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { canonicalPlayersTable } from "./playerIdentity";
import { leaguesTable } from "./leagueFoundation";

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

/** Accepted bulk retrievals are append-only, including repeated provider calculation timestamps. */
export const globalMarketSnapshotsTable = pgTable("global_market_snapshots", {
  id: text("id").primaryKey(),
  valuesAsOf: jsonb("values_as_of").notNull(),
  retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull().defaultNow(),
});

export const globalMarketPlayersTable = pgTable("global_market_players", {
  snapshotId: text("snapshot_id").notNull().references(() => globalMarketSnapshotsTable.id, { onDelete: "restrict" }),
  providerPlayerId: text("provider_player_id").notNull(),
  values: jsonb("values").notNull(),
  rawMetadata: jsonb("raw_metadata").notNull(),
}, table => [
  unique("global_market_players_snapshot_provider_key").on(table.snapshotId, table.providerPlayerId),
]);

export const globalMarketStateTable = pgTable("global_market_state", {
  key: text("key").primaryKey(),
  snapshotId: text("snapshot_id").references(() => globalMarketSnapshotsTable.id, { onDelete: "restrict" }),
  lastSuccessfulAt: timestamp("last_successful_at", { withTimezone: true }),
  syncDate: text("sync_date"),
  latestRunId: text("latest_run_id"),
});

export const globalMarketRunsTable = pgTable("global_market_runs", {
  id: text("id").primaryKey(),
  status: text("status").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  snapshotId: text("snapshot_id").references(() => globalMarketSnapshotsTable.id, { onDelete: "restrict" }),
  recordsFetched: integer("records_fetched"),
  recordsAccepted: integer("records_accepted"),
  counts: jsonb("counts").notNull().default({}),
  warnings: jsonb("warnings").notNull().default([]),
  error: text("error"),
  retryAfterSeconds: integer("retry_after_seconds"),
}, table => [index("global_market_runs_started_idx").on(table.startedAt.desc())]);

/**
 * Immutable provider value states. Provider-specific calculation timestamps
 * live in context JSONB so Stats Guy's valuesAsOf can remain distinct from
 * DraftIQu retrieval/observation timestamps without a schema migration.
 */
export const marketValueSnapshotsTable = pgTable(
  "market_value_snapshots",
  {
    id: text("id").primaryKey(),
    provider: text("provider").notNull(),
    contextKey: text("context_key").notNull(),
    season: integer("season").notNull(),
    providerVersion: text("provider_version").notNull(),
    context: jsonb("context").notNull(),
    contentHash: text("content_hash").notNull(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull().defaultNow(),
    lastObservedAt: timestamp("last_observed_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (table) => [
    unique("market_value_snapshots_provider_context_content_key").on(
      table.provider,
      table.contextKey,
      table.contentHash,
    ),
    index("market_value_snapshots_context_observed_idx").on(
      table.provider,
      table.contextKey,
      table.lastObservedAt.desc(),
    ),
  ],
);

/** Values and retained provider identities belonging to one immutable state. */
export const marketValueSnapshotPlayersTable = pgTable(
  "market_value_snapshot_players",
  {
    id: text("id").primaryKey(),
    snapshotId: text("snapshot_id")
      .notNull()
      .references(() => marketValueSnapshotsTable.id, { onDelete: "cascade" }),
    canonicalPlayerId: text("canonical_player_id").references(
      () => canonicalPlayersTable.id,
      { onDelete: "restrict" },
    ),
    providerPlayerId: text("provider_player_id").notNull(),
    marketValue: numeric("market_value"),
    resolutionStatus: text("resolution_status").notNull(),
    resolutionMetadata: jsonb("resolution_metadata").notNull().default({}),
    rawMetadata: jsonb("raw_metadata").notNull().default({}),
    ...timestamps,
  },
  (table) => [
    unique("market_value_snapshot_players_snapshot_provider_key").on(
      table.snapshotId,
      table.providerPlayerId,
    ),
    index("market_value_snapshot_players_snapshot_canonical_idx").on(
      table.snapshotId,
      table.canonicalPlayerId,
    ),
    check(
      "market_value_snapshot_players_value_safe_check",
      sql`${table.marketValue} IS NULL OR (${table.marketValue} >= 0 AND ${table.marketValue} <= 9007199254740991)`,
    ),
  ],
);

/** Every explicit refresh attempt, including disabled/provider failures. */
export const marketValueSyncRunsTable = pgTable(
  "market_value_sync_runs",
  {
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    contextKey: text("context_key").notNull(),
    /** Provider request identity is intentionally independent from league context. */
    requestKey: text("request_key").notNull(),
    season: integer("season"),
    context: jsonb("context"),
    status: text("status").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    snapshotId: text("snapshot_id").references(() => marketValueSnapshotsTable.id, {
      onDelete: "restrict",
    }),
    recordsFetched: integer("records_fetched"),
    recordsAccepted: integer("records_accepted"),
    counts: jsonb("counts").notNull().default({}),
    warnings: jsonb("warnings").notNull().default([]),
    error: text("error"),
    retryAfterSeconds: integer("retry_after_seconds"),
    ...timestamps,
  },
  (table) => [
    index("market_value_sync_runs_context_started_idx").on(
      table.provider,
      table.requestKey,
      table.startedAt.desc(),
    ),
    index("market_value_sync_runs_request_started_idx").on(
      table.provider,
      table.requestKey,
      table.startedAt.desc(),
    ),
    index("market_value_sync_runs_league_started_idx").on(
      table.leagueId,
      table.startedAt.desc(),
    ),
  ],
);

export type MarketValueSnapshot = typeof marketValueSnapshotsTable.$inferSelect;
export type MarketValueSnapshotPlayer =
  typeof marketValueSnapshotPlayersTable.$inferSelect;
export type MarketValueSyncRun = typeof marketValueSyncRunsTable.$inferSelect;