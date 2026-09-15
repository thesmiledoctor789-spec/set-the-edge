import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const identityTimestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const canonicalPlayersTable = pgTable(
  "canonical_players",
  {
    id: text("id").primaryKey(),
    displayName: text("display_name").notNull(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    position: text("position"),
    nflTeam: text("nfl_team"),
    isActive: boolean("is_active").notNull().default(true),
    identitySource: text("identity_source").notNull().default("manual"),
    ...identityTimestamps,
  },
  (table) => [
    index("canonical_players_name_idx").on(table.displayName),
    index("canonical_players_position_team_idx").on(
      table.position,
      table.nflTeam,
    ),
  ],
);

export const playerProviderIdsTable = pgTable(
  "player_provider_ids",
  {
    id: text("id").primaryKey(),
    canonicalPlayerId: text("canonical_player_id")
      .notNull()
      .references(() => canonicalPlayersTable.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerPlayerId: text("provider_player_id").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    ...identityTimestamps,
  },
  (table) => [
    unique("player_provider_ids_provider_identity_key").on(
      table.provider,
      table.providerPlayerId,
    ),
    index("player_provider_ids_player_idx").on(table.canonicalPlayerId),
  ],
);

export const playerAliasesTable = pgTable(
  "player_aliases",
  {
    id: text("id").primaryKey(),
    canonicalPlayerId: text("canonical_player_id")
      .notNull()
      .references(() => canonicalPlayersTable.id, { onDelete: "cascade" }),
    provider: text("provider"),
    alias: text("alias").notNull(),
    normalizedAlias: text("normalized_alias").notNull(),
    ...identityTimestamps,
  },
  (table) => [
    // PostgreSQL's normal UNIQUE semantics treat NULL as distinct. Coalesce
    // the provider while including canonical_player_id so one spelling can
    // legitimately identify multiple players and the resolver can report
    // ambiguity. Repeated aliases for the same player/scope are deduplicated.
    uniqueIndex("player_aliases_provider_normalized_key").on(
      sql`coalesce(${table.provider}, '__global__')`,
      table.normalizedAlias,
      table.canonicalPlayerId,
    ),
    index("player_aliases_normalized_idx").on(table.normalizedAlias),
  ],
);

/** Compatibility path for existing Redraft-local player IDs. */
export const playerLegacyIdsTable = pgTable(
  "player_legacy_ids",
  {
    id: text("id").primaryKey(),
    canonicalPlayerId: text("canonical_player_id")
      .notNull()
      .references(() => canonicalPlayersTable.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    legacyPlayerId: text("legacy_player_id").notNull(),
    ...identityTimestamps,
  },
  (table) => [
    unique("player_legacy_ids_source_identity_key").on(
      table.source,
      table.legacyPlayerId,
    ),
    index("player_legacy_ids_player_idx").on(table.canonicalPlayerId),
  ],
);

export type CanonicalPlayer = typeof canonicalPlayersTable.$inferSelect;
export type PlayerProviderId = typeof playerProviderIdsTable.$inferSelect;