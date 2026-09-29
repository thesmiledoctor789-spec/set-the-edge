import { pool } from "@workspace/db";
import { projectMarketSnapshotIdentities } from "./marketValues";
import {
  buildRankingsBaseline, selectRankingSnapshot,
  type RankingsQuery, type RankingSnapshot, type RankingCanonicalPlayer,
  type RankingProviderRow, type RankingIdentity,
} from "./rankingsBaseline";

/** Read-only global market baseline; deliberately unrelated to league ownership. */
export async function getRankingsBaseline(query: RankingsQuery, client: Pick<typeof pool, "query"> = pool, snapshotId?: string) {
  const snapshots = await client.query<RankingSnapshot>(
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
  const values = await client.query<RankingProviderRow>(
      `SELECT canonical_player_id, provider_player_id, market_value, resolution_status, resolution_metadata, raw_metadata
         FROM market_value_snapshot_players WHERE snapshot_id = $1`, [snapshot.id],
    );
  const identities = await client.query<RankingIdentity>(
      "SELECT provider_player_id, canonical_player_id FROM player_provider_ids WHERE provider = 'sleeper' AND is_active = true",
    );
  return buildRankingsBaseline({ query, snapshot, canonicalPlayers: canonical.rows, rows: await projectMarketSnapshotIdentities(client, values.rows), identities: identities.rows });
}