import { pool } from "@workspace/db";
import {
  fetchSleeperPlayerCatalog,
  populateSleeperPlayerIdentities,
} from "../src/lib/sleeperIdentity";

try {
  const args = process.argv.slice(2);
  const positionalArgs = args[0] === "--" ? args.slice(1) : args;
  if (positionalArgs.length !== 1 || !positionalArgs[0]?.trim()) {
    throw new Error(
      "Usage: pnpm --filter @workspace/api-server run identity:populate -- <existing-sleeper-league-id>",
    );
  }
  const leagueId = positionalArgs[0].trim();
  const league = await pool.query<{
    provider: string;
    provider_league_id: string;
  }>(
    `SELECT provider, provider_league_id
       FROM leagues
      WHERE id = $1`,
    [leagueId],
  );
  if (league.rowCount === 0) {
    throw new Error("League was not found");
  }
  if (league.rows[0].provider !== "sleeper") {
    throw new Error("Identity population only supports an existing Sleeper league");
  }

  // Scope the one-time operation to provider IDs already present in the
  // accepted league snapshots. The bulk catalog remains authoritative, but we
  // do not materialize unrelated NFL players.
  const rosterIds = await pool.query<{ provider_player_id: string }>(
    `SELECT DISTINCT provider_player_id
       FROM roster_snapshot_players
      WHERE league_id = $1
        AND provider_player_id IS NOT NULL`,
    [leagueId],
  );
  const providerPlayerIds = rosterIds.rows.map((row) => row.provider_player_id);
  const catalog = await fetchSleeperPlayerCatalog();
  const result = await populateSleeperPlayerIdentities(catalog, {
    providerPlayerIds,
    leagueId,
  });

  // Keep output operational and non-identifying; detailed player metadata
  // remains in the database and is not printed by this internal command.
  console.log(
    JSON.stringify({
      leagueId,
      provider: league.rows[0].provider,
      providerLeagueId: league.rows[0].provider_league_id,
      rosterProviderIds: providerPlayerIds.length,
      ...result,
    }),
  );
} finally {
  await pool.end();
}
