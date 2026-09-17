import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const migrationUrl = new URL(
  "../../../lib/db/migrations/phase13-production-additive-reference.sql",
  import.meta.url,
);

const requiredTables = [
  "leagues",
  "user_leagues",
  "league_settings_versions",
  "league_teams",
  "league_imports",
  "canonical_players",
  "player_provider_ids",
  "player_aliases",
  "player_legacy_ids",
  "roster_snapshots",
  "roster_snapshot_players",
  "roster_snapshot_slots",
  "league_sync_runs",
  "league_members",
  "league_matchups",
  "league_standings",
  "league_trade_snapshots",
  "market_value_snapshots",
  "market_value_snapshot_players",
  "market_value_sync_runs",
] as const;

const requiredIndexes = [
  "league_settings_versions_league_idx",
  "league_imports_league_idx",
  "league_imports_user_idx",
  "user_leagues_league_idx",
  "user_leagues_user_idx",
  "player_aliases_normalized_idx",
  "player_aliases_provider_normalized_key",
  "roster_snapshots_league_period_idx",
  "roster_snapshots_league_team_period_content_key",
  "canonical_players_name_idx",
  "canonical_players_position_team_idx",
  "league_members_clerk_idx",
  "league_members_league_idx",
  "league_teams_league_idx",
  "league_teams_provider_id_idx",
  "league_trade_snapshots_league_idx",
  "roster_snapshot_players_league_idx",
  "roster_snapshot_players_snapshot_provider_key",
  "player_legacy_ids_player_idx",
  "league_sync_runs_league_started_idx",
  "roster_snapshot_slots_league_idx",
  "player_provider_ids_player_idx",
  "leagues_provider_identity_idx",
  "leagues_provider_idx",
  "leagues_season_idx",
  "league_matchups_league_week_idx",
  "market_value_snapshots_context_observed_idx",
  "league_standings_league_week_idx",
  "market_value_snapshot_players_snapshot_canonical_idx",
  "market_value_sync_runs_context_started_idx",
  "market_value_sync_runs_league_started_idx",
  "market_value_sync_runs_request_started_idx",
] as const;

test("production migration reference exactly covers the reviewed additive shape", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /REVIEW REFERENCE ONLY/i);
  assert.match(sql, /public\.users must already exist with clerk_user_id/i);
  assert.match(sql, /managed Publish/i);

  const tables = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gm)].map(
    (match) => match[1],
  );
  const indexes = [
    ...sql.matchAll(/^CREATE (?:UNIQUE )?INDEX "([^"]+)"/gm),
  ].map((match) => match[1]);
  const constraints = [...sql.matchAll(/^ALTER TABLE .* ADD CONSTRAINT /gm)];

  assert.equal(tables.length, 20);
  assert.equal(indexes.length, 32);
  assert.equal(constraints.length, 42);
  assert.equal(tables.length + indexes.length + constraints.length, 94);
  assert.deepEqual(new Set(tables), new Set(requiredTables));
  assert.deepEqual(new Set(indexes), new Set(requiredIndexes));

  assert.doesNotMatch(sql, /\bDROP\b|\bTRUNCATE\b/i);
  assert.doesNotMatch(sql, /ALTER\s+(?:TABLE\s+\S+\s+)?(?:COLUMN\s+\S+\s+)?TYPE\b/i);
  assert.doesNotMatch(sql, /IF\s+NOT\s+EXISTS/i);
});