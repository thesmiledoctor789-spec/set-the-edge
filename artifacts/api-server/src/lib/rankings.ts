import { pool } from "@workspace/db";
import {
  buildRankingsBaseline, selectRankingSnapshot,
  type RankingsQuery, type RankingSnapshot, type RankingCanonicalPlayer,
  type RankingProviderRow, type RankingIdentity,
} from "./rankingsBaseline";

/** Read-only global market baseline; deliberately unrelated to league ownership. */
export async function getRankingsBaseline(query: RankingsQuery) {
  const snapshots = await pool.query<RankingSnapshot>(
    `SELECT id, provider, provider_version, season, context, retrieved_at, last_observed_at
       FROM market_value_snapshots
      WHERE provider = 'statsguy' AND provider_version = 'market-value-context-v2'
        AND context->>'version' = 'market-value-context-v2'
        AND season = $1 AND context->>'format' = 'non_sf_redraft'
        AND context->>'isDynasty' = 'false'`, [query.season],
  );
  const snapshot = selectRankingSnapshot(snapshots.rows, query.season);
  if (!snapshot) return buildRankingsBaseline({ query, snapshot: null, canonicalPlayers: [], rows: [] });
  const [canonical, values, identities] = await Promise.all([
    pool.query<RankingCanonicalPlayer>("SELECT id, display_name, position, nfl_team, is_active FROM canonical_players"),
    pool.query<RankingProviderRow>(
      `SELECT canonical_player_id, provider_player_id, market_value, resolution_status, resolution_metadata, raw_metadata
         FROM market_value_snapshot_players WHERE snapshot_id = $1`, [snapshot.id],
    ),
    pool.query<RankingIdentity>(
      "SELECT provider_player_id, canonical_player_id FROM player_provider_ids WHERE provider = 'sleeper' AND is_active = true",
    ),
  ]);
  return buildRankingsBaseline({ query, snapshot, canonicalPlayers: canonical.rows, rows: values.rows, identities: identities.rows });
}