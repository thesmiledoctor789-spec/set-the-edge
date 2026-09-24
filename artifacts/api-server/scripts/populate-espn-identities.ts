import { pool } from "@workspace/db";
import {
  fetchEspnNflCatalog,
  planEspnIdentityMappings,
  populateEspnPlayerIdentities,
} from "../src/lib/espnIdentity";
import { fetchSleeperPlayerCatalog } from "../src/lib/sleeperIdentity";

try {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  if (args.some((arg) => arg !== "--apply") || args.filter((arg) => arg === "--apply").length > 1) {
    throw new Error(
      "Usage: node --import tsx scripts/populate-espn-identities.ts [--apply]",
    );
  }
  const apply = args.includes("--apply");
  const sleeperCatalog = await fetchSleeperPlayerCatalog();
  const eligibleSleeperIds = await pool.query<{ provider_player_id: string }>(
    `SELECT DISTINCT mapping.provider_player_id
       FROM player_provider_ids mapping
       JOIN canonical_players player ON player.id = mapping.canonical_player_id
      WHERE mapping.provider = 'sleeper'
        AND mapping.is_active = TRUE
        AND player.is_active = TRUE
        AND player.position IN ('QB', 'RB', 'WR', 'TE', 'K')`,
  );
  const providerEspnIds = eligibleSleeperIds.rows
    .map((row) => sleeperCatalog.get(row.provider_player_id)?.espn_id)
    .map((id) =>
      typeof id === "number" && Number.isSafeInteger(id)
        ? String(id)
        : typeof id === "string"
          ? id
          : "",
    )
    .filter((id) => /^[1-9]\d*$/.test(id));
  const espnCatalog = await fetchEspnNflCatalog({ providerEspnIds });
  const gibbsSourceRows = espnCatalog.athletes.filter(
    (athlete) =>
      athlete.id === "4429795"
      && athlete.aliases.some((name) => name === "Jahmyr Gibbs"),
  );
  if (gibbsSourceRows.length !== 1) {
    throw new Error("ESPN source did not uniquely corroborate Jahmyr Gibbs as 4429795");
  }
  const gibbsCanonicals = await pool.query<{
    id: string;
    display_name: string;
    position: string | null;
    nfl_team: string | null;
  }>(
    `SELECT id, display_name, position, nfl_team
       FROM canonical_players
      WHERE is_active = TRUE AND display_name = 'Jahmyr Gibbs'`,
  );
  const gibbsSleeperMappings = await pool.query<{
    canonical_player_id: string;
    provider_player_id: string;
  }>(
    `SELECT canonical_player_id, provider_player_id
       FROM player_provider_ids
      WHERE provider = 'sleeper' AND is_active = TRUE
        AND canonical_player_id = ANY($1::text[])`,
    [gibbsCanonicals.rows.map((row) => row.id)],
  );
  const gibbsPlan = planEspnIdentityMappings(
    gibbsCanonicals.rows.map((row) => ({
      id: row.id,
      displayName: row.display_name,
      position: row.position,
      nflTeam: row.nfl_team,
      sleeperProviderIds: gibbsSleeperMappings.rows
        .filter((mapping) => mapping.canonical_player_id === row.id)
        .map((mapping) => mapping.provider_player_id),
    })),
    espnCatalog,
    sleeperCatalog,
  );
  if (
    gibbsPlan.proposals.length !== 1
    || gibbsPlan.proposals[0].espnPlayerId !== "4429795"
  ) {
    throw new Error("Canonical Jahmyr Gibbs did not uniquely resolve to ESPN athlete 4429795");
  }
  // All source and canonical invariants are checked before apply mode is
  // allowed to enter its mutation transaction.
  const result = await populateEspnPlayerIdentities(espnCatalog, sleeperCatalog, { apply });
  const { unresolved, ...resultCounts } = result;
  const unresolvedByPosition = Object.fromEntries(
    [...new Set(unresolved.map((player) => player.position ?? "UNKNOWN"))]
      .sort()
      .map((position) => [
        position,
        unresolved.filter((player) => (player.position ?? "UNKNOWN") === position).length,
      ]),
  );
  const unresolvedByReason = Object.fromEntries(
    [...new Set(unresolved.map((player) => player.reason))]
      .sort()
      .map((reason) => [
        reason,
        unresolved.filter((player) => player.reason === reason).length,
      ]),
  );
  console.log(JSON.stringify({
    mode: apply ? "apply" : "dry-run",
    source: espnCatalog.source,
    sourceFetchedAt: espnCatalog.fetchedAt,
    espnAthletes: espnCatalog.athletes.length,
    jahmyrGibbsEspnId: "4429795",
    jahmyrGibbsCanonicalPlayerId: gibbsPlan.proposals[0].canonicalPlayerId,
    sleeperEspnIdsConsidered: new Set(providerEspnIds).size,
    individuallyRequestedEspnIds: espnCatalog.supplementedEspnIds?.length ?? 0,
    unresolvedByPosition,
    unresolvedByReason,
    unresolvedPlayers: unresolved.map((player) => ({
      name: player.displayName,
      position: player.position,
      team: player.nflTeam,
      sleeperEspnIdPresent: player.hasSleeperEspnId,
      reason: player.reason,
      evidenceSource: player.hasSleeperEspnId
        ? "Sleeper espn_id corroborated against ESPN roster/athlete records"
        : "ESPN roster/athlete full, display, and structured names plus controlled canonical aliases",
      espnExactNameCandidates: player.exactNameCandidates,
    })),
    ...resultCounts,
  }));
} finally {
  await pool.end();
}