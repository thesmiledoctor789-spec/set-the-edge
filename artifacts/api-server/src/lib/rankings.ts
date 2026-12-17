import { applyScoringFormat } from "./valuation/rankingAdjust";
import { loadSeasonStats, matchStatLines } from "./sharedNfl/playerStats";
import { pool } from "@workspace/db";
import { projectMarketSnapshotIdentities, readMarketPlayers } from "./marketValues";
import {
  buildRankingsBaseline, selectRankingSnapshot,
  type RankingsQuery, type RankingSnapshot, type RankingCanonicalPlayer,
  type RankingProviderRow, type RankingIdentity,
} from "./rankingsBaseline";

/** Read-only global market baseline; deliberately unrelated to league ownership. */
export async function getRankingsBaseline(query: RankingsQuery, client: Pick<typeof pool, "query"> = pool, snapshotId?: string) {
  const global = await client.query<RankingSnapshot>(
    `SELECT s.id, 'statsguy' AS provider, 'statsguy-global-v1' AS provider_version,
       $1::integer AS season, jsonb_build_object('version','statsguy-global-v1','season',$1::integer,
       'format','non_sf_redraft','isDynasty',false,'providerValueAsOf',s.values_as_of->>'non_sf_redraft') AS context,
       s.retrieved_at, s.retrieved_at AS last_observed_at
       FROM global_market_snapshots s
       JOIN global_market_state state ON state.snapshot_id=s.id AND state.key='statsguy'
       WHERE ($2::text IS NULL OR s.id=$2)
       UNION ALL
       SELECT s.id, 'statsguy', 'statsguy-global-v1', $1::integer,
       jsonb_build_object('version','statsguy-global-v1','season',$1::integer,
       'format','non_sf_redraft','isDynasty',false,'providerValueAsOf',s.values_as_of->>'non_sf_redraft'),
       s.retrieved_at, s.retrieved_at
       FROM global_market_snapshots s WHERE $2::text IS NOT NULL AND s.id=$2`, [query.season, snapshotId ?? null],
  );
  const snapshots = global.rows.length ? global : await client.query<RankingSnapshot>(
    `SELECT id, provider, provider_version, season, context, retrieved_at, last_observed_at
       FROM market_value_snapshots
      WHERE provider = 'statsguy' AND provider_version = 'market-value-context-v2'
        AND context->>'version' = 'market-value-context-v2'
        AND season = $1 AND context->>'format' = 'non_sf_redraft'
        AND context->>'isDynasty' = 'false'
        AND ($2::text IS NULL OR id = $2)`, [query.season, snapshotId ?? null],
  );
  const snapshot = selectRankingSnapshot(snapshots.rows, query.season);
  if (!snapshot) return buildRankingsBaseline({ query, snapshot: null, canonicalPlayers: [], rows: [] });
  // Sequential queries also support one transaction-bound pg Client.
  const canonical = await client.query<RankingCanonicalPlayer>("SELECT id, display_name, position, nfl_team, is_active FROM canonical_players");
  const values = await readMarketPlayers(client, snapshot.id, "non_sf_redraft");
  const identities = await client.query<RankingIdentity>(
      "SELECT provider_player_id, canonical_player_id FROM player_provider_ids WHERE provider = 'sleeper' AND is_active = true",
    );
  const board = buildRankingsBaseline({ query, snapshot, canonicalPlayers: canonical.rows, rows: await projectMarketSnapshotIdentities(client, values), identities: identities.rows });
  if (query.scoringFormat === "PPR") return applyScoringFormat(board, new Map(), null);
  // Read on the shared pool, never on `client`: inside a caller's transaction a missing stats table would abort it.
  const stats = await loadSeasonStats(query.season);
  const lines = matchStatLines(board.players.map((player) => ({ id: player.canonicalPlayerId, name: player.playerName, position: player.position })), stats.players);
  return applyScoringFormat(board, lines, stats.season);
}