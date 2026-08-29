// Complete-ranking helpers (Bug 2).
//
// The Draft Profile persists the ENTIRE ordered cheat sheet (`rankings`: an
// ordered list of playerIds). This module keeps that list complete and
// deterministic against a live player pool, and derives the per-player
// `rankOverride` signal the Decision Engine consumes — WITHOUT the engine
// having to know anything changed.
//
// Rules enforced here:
//  - Every player in the pool appears exactly once. No duplicates, no gaps.
//  - Players already in `rankings` keep their relative order.
//  - New players (in the pool but not yet ranked) are appended in consensus
//    ADP order, after all previously-ranked players.
//  - Stale ids (ranked but no longer in the pool) are dropped.

import type { UserDraftProfile } from "./draftProfileModels";

/** A pool row this module needs: an id and its consensus ADP. */
export interface RankablePlayer {
  playerId: string;
  adp: number;
}

/**
 * Difference shown beside a user's rank.
 *
 * This intentionally compares the exact displayed ADP value with the current
 * 1-based user rank. It is not consensus-order movement, prior rank movement,
 * or a recommendation score.
 */
export function rankingDeltaFromAdp(adp: number, userRank: number): number {
  if (!Number.isFinite(adp) || !Number.isFinite(userRank) || userRank < 1) {
    return 0;
  }
  return Math.round(adp - userRank);
}

/** Consensus rank map (1-based) from the pool, ordered by ADP ascending. */
export function consensusRanks(
  pool: readonly RankablePlayer[],
): Map<string, number> {
  const ordered = [...pool].sort((a, b) => a.adp - b.adp);
  return new Map(ordered.map((p, i) => [p.playerId, i + 1]));
}

/**
 * Merge a stored (possibly partial or stale) ranking against the live pool
 * into a COMPLETE ordered list of playerIds. Deterministic:
 *  1. Keep stored ids that still exist in the pool, in their stored order.
 *  2. Append pool ids not present in the stored list, in consensus ADP order.
 */
export function completeRanking(
  storedRankings: readonly string[] | undefined,
  pool: readonly RankablePlayer[],
): string[] {
  const inPool = new Set(pool.map((p) => p.playerId));
  const seen = new Set<string>();
  const result: string[] = [];

  for (const id of storedRankings ?? []) {
    if (inPool.has(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }

  const remaining = pool
    .filter((p) => !seen.has(p.playerId))
    .sort((a, b) => a.adp - b.adp);
  for (const p of remaining) result.push(p.playerId);

  return result;
}

/**
 * Build a COMPLETE playerId → rank (1-based) map from a stored (possibly
 * partial/stale) ranking reconciled against the live pool. Every pool player
 * gets exactly one rank — this is what draft-room consumers should display and
 * sort by, since `rankOverride` intentionally covers only consensus deviations.
 */
export function completeRankMap(
  storedRankings: readonly string[] | undefined,
  pool: readonly RankablePlayer[],
): Map<string, number> {
  const order = completeRanking(storedRankings, pool);
  const map = new Map<string, number>();
  order.forEach((id, i) => map.set(id, i + 1));
  return map;
}

/**
 * Move a player to a target index (insert semantics: moving #5 to #2 yields
 * 1,5,2,3,4). Returns a NEW complete ordering. Both ids must be present.
 */
export function moveInRanking(
  rankings: readonly string[],
  dragId: string,
  targetId: string,
): string[] {
  const ids = [...rankings];
  const from = ids.indexOf(dragId);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return ids;
  ids.splice(from, 1);
  ids.splice(to, 0, dragId);
  return ids;
}

/**
 * Derive the per-player `rankOverride` map from a complete ranking. Only
 * players whose ranked position deviates from their consensus position get a
 * value — consensus-position players stay neutral in the Decision Engine,
 * preserving the pre-existing "no opinion" semantics.
 */
export function deriveRankOverrides(
  rankings: readonly string[],
  consensus: ReadonlyMap<string, number>,
): Map<string, number> {
  const overrides = new Map<string, number>();
  rankings.forEach((id, i) => {
    const rank = i + 1;
    if (consensus.get(id) !== rank) overrides.set(id, rank);
  });
  return overrides;
}
