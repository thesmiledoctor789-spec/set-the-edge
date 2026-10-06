import type { Pool } from "pg";
import { fetchSleeperPlayerCatalog, normalizeSleeperPlayer, populateSleeperPlayerIdentities, type SleeperPlayerCatalog } from "./sleeperIdentity";
import { fetchEspnNflCatalog, normalizeEspnName, populateEspnPlayerIdentities } from "./espnIdentity";
import { resolveCanonicalPlayer } from "./playerIdentity";
import { logger } from "./logger";

export interface RankingPlayerCandidate {
  canonicalPlayerId: string;
  sleeperId: string;
  playerName: string;
  position: string;
  team: string | null;
  espnId: string | null;
}

/** Only authorized full-name normalization, never initials/nicknames/fuzzy merges. */
export function matchingSleeperCandidateIds(catalog: SleeperPlayerCatalog, name: string, position: string) {
  return [...catalog].filter(([id, value]) => {
    const player = normalizeSleeperPlayer(id, value);
    return player && player.position === position
      && normalizeEspnName(player.displayName) === normalizeEspnName(name);
  }).map(([id]) => id).sort();
}

/** Uses the same strict population and exact-provider resolver as season sync.
 * Search materializes authoritative identities, never changes a ranking set.
 */
export async function materializeRankingCandidates(database: Pool, catalog: SleeperPlayerCatalog, ids: readonly string[]) {
  if (!ids.length) return [];
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('sleeper-player-identity-population'))");
    await populateSleeperPlayerIdentities(catalog, { providerPlayerIds: ids, client });
    const candidates: RankingPlayerCandidate[] = [];
    for (const sleeperId of ids) {
      const resolution = await resolveCanonicalPlayer({ provider: "sleeper", providerPlayerId: sleeperId }, {
        client, allowNameFallback: false,
      });
      if (resolution.status !== "RESOLVED") continue;
      const row = (await client.query<{
        playerName: string; position: string; team: string | null; espnId: string | null;
      }>(`SELECT p.display_name AS "playerName",p.position,p.nfl_team AS team,
        (SELECT i.provider_player_id FROM player_provider_ids i
          WHERE i.canonical_player_id=p.id AND i.provider='espn' AND i.is_active=true LIMIT 1) AS "espnId"
        FROM canonical_players p WHERE p.id=$1 AND p.is_active=true AND p.position IN ('QB','RB','WR','TE')`,
      [resolution.canonicalPlayerId])).rows[0];
      const source = normalizeSleeperPlayer(sleeperId, catalog.get(sleeperId));
      if (row && source && normalizeEspnName(row.playerName) === normalizeEspnName(source.displayName)
        && row.position === source.position) {
        candidates.push({ canonicalPlayerId: resolution.canonicalPlayerId, sleeperId, ...row });
      }
    }
    await client.query("COMMIT");
    return candidates;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export async function enrichRankingCandidateEspn(database: Pool, catalog: SleeperPlayerCatalog, candidates: RankingPlayerCandidate[]) {
  if (!candidates.length) return;
  const providerEspnIds = candidates.flatMap(candidate => {
    const raw = catalog.get(candidate.sleeperId)?.espn_id;
    const id = typeof raw === "number" ? String(raw) : raw;
    return typeof id === "string" && /^[1-9]\d*$/.test(id) ? [id] : [];
  });
  // A missing Sleeper espn_id is not fatal: the existing ESPN planner also
  // corroborates unique normalized full-name + position + current NFL team.
  const espn = await fetchEspnNflCatalog({ providerEspnIds });
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('espn-player-identity-population'))");
    await populateEspnPlayerIdentities(espn, catalog, {
      apply: true, client, canonicalPlayerIds: candidates.map(candidate => candidate.canonicalPlayerId),
    });
    const mappings = (await client.query<{ canonical_player_id: string; provider_player_id: string }>(
      `SELECT canonical_player_id,provider_player_id FROM player_provider_ids
       WHERE provider='espn' AND is_active=true AND canonical_player_id=ANY($1::text[])`,
      [candidates.map(candidate => candidate.canonicalPlayerId)],
    )).rows;
    for (const candidate of candidates) {
      const ids = mappings.filter(row => row.canonical_player_id === candidate.canonicalPlayerId);
      candidate.espnId = ids.length === 1 ? ids[0].provider_player_id : null;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

/** Bootstrap only missing positive-value IDs from the latest accepted global
 * snapshot. Provider outages never remove existing identities or draft rows.
 */
export async function bootstrapRankingMarketIdentities(database: Pool, dependencies: {
  fetchCatalog?: typeof fetchSleeperPlayerCatalog;
  materialize?: typeof materializeRankingCandidates;
  enrich?: typeof enrichRankingCandidateEspn;
} = {}): Promise<string[]> {
  const missing = (await database.query<{ provider_player_id: string }>(`SELECT p.provider_player_id
    FROM global_market_players p JOIN global_market_state state ON state.snapshot_id=p.snapshot_id AND state.key='statsguy'
    WHERE jsonb_typeof(p.values->'non_sf_redraft')='number'
      AND (p.values->>'non_sf_redraft')::numeric > 0
      AND NOT EXISTS(SELECT 1 FROM player_provider_ids i WHERE i.provider='sleeper' AND i.provider_player_id=p.provider_player_id)`)).rows;
  if (!missing.length) return [];
  let catalog: SleeperPlayerCatalog;
  try { catalog = await (dependencies.fetchCatalog ?? fetchSleeperPlayerCatalog)(); }
  catch (err) {
    logger.warn({ err }, "Ranking identity bootstrap unavailable; saved players retained");
    return ["Sleeper identity provider unavailable; saved players retained. Newly eligible players will be retried on refresh."];
  }
  const candidates = await (dependencies.materialize ?? materializeRankingCandidates)(database, catalog, missing.map(row => row.provider_player_id));
  try { await (dependencies.enrich ?? enrichRankingCandidateEspn)(database, catalog, candidates); }
  catch (err) {
    logger.warn({ err }, "ESPN identity enrichment unavailable for newly eligible ranking players");
    return ["ESPN identity enrichment unavailable; canonical players retained with initials until a verified photo is available."];
  }
  return [];
}
