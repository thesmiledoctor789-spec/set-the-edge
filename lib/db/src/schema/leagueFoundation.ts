import {
  boolean,
  foreignKey,
  integer,
  index,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  unique,
} from "drizzle-orm/pg-core";
import { usersTable } from "./appTables";
import { canonicalPlayersTable } from "./playerIdentity";

const foundationTimestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

/**
 * Stable, account-independent league identity. Provider IDs are authoritative
 * only for the provider named in `provider`; local identities are deliberately
 * namespaced by the importing user's session.
 */
export const leaguesTable = pgTable(
  "leagues",
  {
    id: text("id").primaryKey(),
    provider: text("provider").notNull(),
    providerLeagueId: text("provider_league_id").notNull(),
    season: text("season").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull().default("IMPORTED"),
    lastSuccessfulImportAt: timestamp("last_successful_import_at", {
      withTimezone: true,
    }),
    syncMetadata: jsonb("sync_metadata").notNull().default({}),
    ...foundationTimestamps,
  },
  (table) => [
    uniqueIndex("leagues_provider_identity_idx").on(
      table.provider,
      table.providerLeagueId,
      table.season,
    ),
    index("leagues_provider_idx").on(table.provider),
    index("leagues_season_idx").on(table.season),
  ],
);

/**
 * Immutable-ish revisions of the league's settings. New provider syncs append
 * a revision; they do not rewrite the values used by prior analysis.
 */
export const leagueSettingsVersionsTable = pgTable(
  "league_settings_versions",
  {
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    scoringFormat: text("scoring_format").notNull(),
    pprValue: numeric("ppr_value"),
    teamCount: integer("team_count").notNull(),
    qbSlots: integer("qb_slots").notNull(),
    rbSlots: integer("rb_slots").notNull(),
    wrSlots: integer("wr_slots").notNull(),
    teSlots: integer("te_slots").notNull(),
    flexSlots: integer("flex_slots").notNull(),
    superflex: boolean("superflex").notNull(),
    kSlots: integer("k_slots").notNull(),
    defSlots: integer("def_slots").notNull(),
    benchSpots: integer("bench_spots").notNull(),
    values: jsonb("values").notNull(),
    /**
     * Hash of the authoritative scoring/roster configuration only. Provider
     * labels, timestamps, and other cosmetic metadata are intentionally not
     * part of this value so a sync does not create a revision for noise.
     */
    materialFingerprint: text("material_fingerprint"),
    source: text("source").notNull(),
    effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull().defaultNow(),
    ...foundationTimestamps,
  },
  (table) => [
    unique("league_settings_versions_league_revision_key").on(
      table.leagueId,
      table.revision,
    ),
    index("league_settings_versions_league_idx").on(
      table.leagueId,
      table.revision.desc(),
    ),
  ],
);

/**
 * A provider's stable team identity within a league. `teamKey` is required
 * even when a provider has no team ID, allowing local imports to remain
 * deterministic without treating a manager display name as identity.
 */
export const leagueTeamsTable = pgTable(
  "league_teams",
  {
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    providerTeamId: text("provider_team_id"),
    teamKey: text("team_key").notNull(),
    name: text("name").notNull(),
    managerName: text("manager_name"),
    source: text("source").notNull(),
    ...foundationTimestamps,
  },
  (table) => [
    unique("league_teams_league_team_key").on(table.leagueId, table.teamKey),
    unique("league_teams_league_id_id_key").on(table.leagueId, table.id),
    uniqueIndex("league_teams_provider_id_idx").on(
      table.leagueId,
      table.providerTeamId,
    ),
    index("league_teams_league_idx").on(table.leagueId),
  ],
);

/**
 * Explicit access, not inferred ownership. A selected team is only a user
 * preference; no public provider league/team response can verify ownership.
 */
export const userLeaguesTable = pgTable(
  "user_leagues",
  {
    clerkUserId: text("clerk_user_id")
      .notNull()
      .references(() => usersTable.clerkUserId, { onDelete: "cascade" }),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    selectedTeamId: text("selected_team_id"),
    role: text("role").notNull().default("owner"),
    ownershipVerified: boolean("ownership_verified").notNull().default(false),
    ...foundationTimestamps,
  },
  (table) => [
    unique("user_leagues_user_league_key").on(table.clerkUserId, table.leagueId),
    unique("user_leagues_user_league_team_key").on(
      table.clerkUserId,
      table.leagueId,
      table.selectedTeamId,
    ),
    index("user_leagues_user_idx").on(table.clerkUserId),
    index("user_leagues_league_idx").on(table.leagueId),
    foreignKey({
      columns: [table.leagueId, table.selectedTeamId],
      foreignColumns: [leagueTeamsTable.leagueId, leagueTeamsTable.id],
      name: "user_leagues_selected_team_same_league_fk",
    }),
  ],
);

/** Private original browser snapshot and retry/idempotency record. */
export const leagueImportsTable = pgTable(
  "league_imports",
  {
    id: text("id").primaryKey(),
    clerkUserId: text("clerk_user_id")
      .notNull()
      .references(() => usersTable.clerkUserId, { onDelete: "cascade" }),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    provider: text("provider").notNull(),
    rawSnapshot: jsonb("raw_snapshot"),
    localIdentityNamespace: text("local_identity_namespace"),
    // Nullable keeps this additive migration compatible with any pre-existing
    // import rows; all new imports write a fingerprint.
    requestFingerprint: text("request_fingerprint"),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("league_imports_user_idempotency_key").on(
      table.clerkUserId,
      table.idempotencyKey,
    ),
    index("league_imports_league_idx").on(table.leagueId),
    index("league_imports_user_idx").on(table.clerkUserId),
  ],
);

export const rosterSnapshotsTable = pgTable(
  "roster_snapshots",
  {
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => leagueTeamsTable.id, { onDelete: "cascade" }),
    settingsRevision: integer("settings_revision"),
    scoringPeriod: integer("scoring_period"),
    contentFingerprint: text("content_fingerprint"),
    source: text("source").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
    ...foundationTimestamps,
  },
  (table) => [
    unique("roster_snapshots_league_team_period_key").on(
      table.leagueId,
      table.teamId,
      table.scoringPeriod,
      table.capturedAt,
    ),
    unique("roster_snapshots_id_league_team_key").on(
      table.id,
      table.leagueId,
      table.teamId,
    ),
    unique("roster_snapshots_id_league_key").on(
      table.id,
      table.leagueId,
    ),
    unique("roster_snapshots_league_team_period_content_key").on(
      table.leagueId,
      table.teamId,
      table.scoringPeriod,
      table.contentFingerprint,
    ),
    index("roster_snapshots_league_period_idx").on(
      table.leagueId,
      table.scoringPeriod,
    ),
    foreignKey({
      columns: [table.leagueId, table.settingsRevision],
      foreignColumns: [
        leagueSettingsVersionsTable.leagueId,
        leagueSettingsVersionsTable.revision,
      ],
      name: "roster_snapshots_settings_revision_fk",
    }),
    foreignKey({
      columns: [table.leagueId, table.teamId],
      foreignColumns: [leagueTeamsTable.leagueId, leagueTeamsTable.id],
      name: "roster_snapshots_team_same_league_fk",
    }),
  ],
);

export const rosterSnapshotPlayersTable = pgTable(
  "roster_snapshot_players",
  {
    id: text("id").primaryKey(),
    snapshotId: text("snapshot_id")
      .notNull()
      .references(() => rosterSnapshotsTable.id, { onDelete: "cascade" }),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => leagueTeamsTable.id, { onDelete: "cascade" }),
    // A provider player can be retained safely before canonical resolution.
    // Never invent a canonical player merely to satisfy this foreign key.
    canonicalPlayerId: text("canonical_player_id").references(
      () => canonicalPlayersTable.id,
      { onDelete: "restrict" },
    ),
    rosterStatus: text("roster_status").notNull(),
    lineupStatus: text("lineup_status"),
    providerPlayerId: text("provider_player_id"),
    resolutionStatus: text("resolution_status").notNull().default("UNRESOLVED"),
    resolutionMetadata: jsonb("resolution_metadata").notNull().default({}),
    rawMetadata: jsonb("raw_metadata").notNull().default({}),
    ...foundationTimestamps,
  },
  (table) => [
    unique("roster_snapshot_players_snapshot_player_key").on(
      table.snapshotId,
      table.canonicalPlayerId,
    ),
    unique("roster_snapshot_players_snapshot_provider_key").on(
      table.snapshotId,
      table.providerPlayerId,
    ),
    index("roster_snapshot_players_league_idx").on(table.leagueId),
    foreignKey({
      columns: [table.leagueId, table.teamId],
      foreignColumns: [leagueTeamsTable.leagueId, leagueTeamsTable.id],
      name: "roster_snapshot_players_team_same_league_fk",
    }),
    foreignKey({
      columns: [table.snapshotId, table.leagueId, table.teamId],
      foreignColumns: [
        rosterSnapshotsTable.id,
        rosterSnapshotsTable.leagueId,
        rosterSnapshotsTable.teamId,
      ],
      name: "roster_snapshot_players_snapshot_team_same_league_fk",
    }),
  ],
);

/**
 * Starter slots are separate from player rows so an empty Sleeper starter
 * sentinel ("0") and duplicate/position-specific starter slots remain
 * lossless. `providerPlayerId` is nullable for an empty slot.
 */
export const rosterSnapshotSlotsTable = pgTable(
  "roster_snapshot_slots",
  {
    id: text("id").primaryKey(),
    snapshotId: text("snapshot_id")
      .notNull()
      .references(() => rosterSnapshotsTable.id, { onDelete: "cascade" }),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => leagueTeamsTable.id, { onDelete: "cascade" }),
    slotIndex: integer("slot_index").notNull(),
    slotName: text("slot_name"),
    providerPlayerId: text("provider_player_id"),
    slotStatus: text("slot_status").notNull().default("STARTER"),
    rawMetadata: jsonb("raw_metadata").notNull().default({}),
    ...foundationTimestamps,
  },
  (table) => [
    unique("roster_snapshot_slots_snapshot_index_key").on(
      table.snapshotId,
      table.slotIndex,
    ),
    index("roster_snapshot_slots_league_idx").on(table.leagueId),
    foreignKey({
      columns: [table.leagueId, table.teamId],
      foreignColumns: [leagueTeamsTable.leagueId, leagueTeamsTable.id],
      name: "roster_snapshot_slots_team_same_league_fk",
    }),
    foreignKey({
      columns: [table.snapshotId, table.leagueId, table.teamId],
      foreignColumns: [
        rosterSnapshotsTable.id,
        rosterSnapshotsTable.leagueId,
        rosterSnapshotsTable.teamId,
      ],
      name: "roster_snapshot_slots_snapshot_team_same_league_fk",
    }),
  ],
);

export const leagueSyncRunsTable = pgTable(
  "league_sync_runs",
  {
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    season: text("season").notNull(),
    week: integer("week"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    status: text("status").notNull(),
    recordsFetched: integer("records_fetched"),
    recordsAccepted: integer("records_accepted"),
    counts: jsonb("counts").notNull().default({}),
    warnings: jsonb("warnings").notNull().default([]),
    error: text("error"),
    snapshotId: text("snapshot_id"),
    settingsRevision: integer("settings_revision"),
    ...foundationTimestamps,
  },
  (table) => [
    index("league_sync_runs_league_started_idx").on(
      table.leagueId,
      table.startedAt.desc(),
    ),
    foreignKey({
      columns: [table.snapshotId, table.leagueId],
      foreignColumns: [rosterSnapshotsTable.id, rosterSnapshotsTable.leagueId],
      name: "league_sync_runs_snapshot_same_league_fk",
    }),
    foreignKey({
      columns: [table.leagueId, table.settingsRevision],
      foreignColumns: [
        leagueSettingsVersionsTable.leagueId,
        leagueSettingsVersionsTable.revision,
      ],
      name: "league_sync_runs_settings_revision_fk",
    }),
  ],
);

/** Provider users/managers are data, not league/team identity or authorization. */
export const leagueMembersTable = pgTable(
  "league_members",
  {
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerUserId: text("provider_user_id").notNull(),
    clerkUserId: text("clerk_user_id").references(() => usersTable.clerkUserId, {
      onDelete: "set null",
    }),
    teamId: text("team_id"),
    displayName: text("display_name"),
    metadata: jsonb("metadata").notNull().default({}),
    ...foundationTimestamps,
  },
  (table) => [
    unique("league_members_provider_identity_key").on(
      table.leagueId,
      table.provider,
      table.providerUserId,
    ),
    index("league_members_league_idx").on(table.leagueId),
    index("league_members_clerk_idx").on(table.clerkUserId),
    foreignKey({
      columns: [table.leagueId, table.teamId],
      foreignColumns: [leagueTeamsTable.leagueId, leagueTeamsTable.id],
      name: "league_members_team_same_league_fk",
    }),
  ],
);

/**
 * One row per provider matchup participant. Unknown participants are retained
 * with a provider roster id and nullable local team id.
 */
export const leagueMatchupsTable = pgTable(
  "league_matchups",
  {
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    season: text("season").notNull(),
    week: integer("week").notNull(),
    matchupId: text("matchup_id").notNull(),
    teamId: text("team_id").references(() => leagueTeamsTable.id, {
      onDelete: "set null",
    }),
    providerTeamId: text("provider_team_id"),
    points: numeric("points"),
    customPoints: numeric("custom_points"),
    completionState: text("completion_state").notNull().default("UNKNOWN"),
    contentFingerprint: text("content_fingerprint").notNull(),
    rawMetadata: jsonb("raw_metadata").notNull().default({}),
    ...foundationTimestamps,
  },
  (table) => [
    unique("league_matchups_participant_identity_key").on(
      table.leagueId,
      table.season,
      table.week,
      table.matchupId,
      table.providerTeamId,
    ),
    unique("league_matchups_content_key").on(
      table.leagueId,
      table.season,
      table.week,
      table.matchupId,
      table.providerTeamId,
      table.contentFingerprint,
    ),
    index("league_matchups_league_week_idx").on(
      table.leagueId,
      table.season,
      table.week,
    ),
    foreignKey({
      columns: [table.leagueId, table.teamId],
      foreignColumns: [leagueTeamsTable.leagueId, leagueTeamsTable.id],
      name: "league_matchups_team_same_league_fk",
    }),
  ],
);

/**
 * Raw provider standings are retained without deriving or rounding a record.
 * `pointsFor`/`pointsAgainst` remain numeric so decimal Sleeper values survive.
 */
export const leagueStandingsTable = pgTable(
  "league_standings",
  {
    id: text("id").primaryKey(),
    leagueId: text("league_id")
      .notNull()
      .references(() => leaguesTable.id, { onDelete: "cascade" }),
    season: text("season").notNull(),
    week: integer("week"),
    teamId: text("team_id").references(() => leagueTeamsTable.id, {
      onDelete: "set null",
    }),
    providerTeamId: text("provider_team_id").notNull(),
    wins: integer("wins"),
    losses: integer("losses"),
    ties: integer("ties"),
    pointsFor: numeric("points_for"),
    pointsAgainst: numeric("points_against"),
    contentFingerprint: text("content_fingerprint").notNull(),
    rawMetadata: jsonb("raw_metadata").notNull().default({}),
    ...foundationTimestamps,
  },
  (table) => [
    unique("league_standings_team_identity_key").on(
      table.leagueId,
      table.season,
      table.week,
      table.providerTeamId,
    ),
    index("league_standings_league_week_idx").on(
      table.leagueId,
      table.season,
      table.week,
    ),
    foreignKey({
      columns: [table.leagueId, table.teamId],
      foreignColumns: [leagueTeamsTable.leagueId, leagueTeamsTable.id],
      name: "league_standings_team_same_league_fk",
    }),
  ],
);

export type League = typeof leaguesTable.$inferSelect;
export type LeagueSettingsVersion = typeof leagueSettingsVersionsTable.$inferSelect;
export type LeagueTeam = typeof leagueTeamsTable.$inferSelect;
export type UserLeague = typeof userLeaguesTable.$inferSelect;
export type LeagueImport = typeof leagueImportsTable.$inferSelect;
export type RosterSnapshot = typeof rosterSnapshotsTable.$inferSelect;
export type RosterSnapshotPlayer = typeof rosterSnapshotPlayersTable.$inferSelect;
export type LeagueSyncRun = typeof leagueSyncRunsTable.$inferSelect;
export type LeagueMatchup = typeof leagueMatchupsTable.$inferSelect;
export type LeagueStanding = typeof leagueStandingsTable.$inferSelect;
export type LeagueMember = typeof leagueMembersTable.$inferSelect;