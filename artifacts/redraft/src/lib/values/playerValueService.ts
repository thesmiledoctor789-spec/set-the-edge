// PlayerValueEngine v1.0 — turns projections + league scoring into fantasy
// points and ranks. Pure and league-driven: recompute with a different
// League object and every value updates. Consumes the ACTIVE projection via
// the projection resolver, never the default projection directly.
import type { League } from "@/lib/league";
import {
  getActiveProjection,
  type HasProjections,
} from "@/lib/projections/projectionResolver";
import { calculateFantasyPoints } from "@/lib/scoring/fantasyPoints";
import { getProjectionOverrides } from "@/lib/profile/draftProfileStore";

export const PLAYER_VALUE_ENGINE_VERSION = "1.0.0";

/** Minimal player shape the value service needs. */
export interface ValueInput extends HasProjections {
  playerId: string;
  position: string;
  adp: number;
}

export interface PlayerValue {
  playerId: string;
  fantasyPoints: number;
  /** 1-based rank across all players (higher points = better rank). */
  overallRank: number;
  /** 1-based rank within the player's position. */
  positionalRank: number;
}

/**
 * Computes fantasy points, overall rank, and positional rank for every
 * player under the given league scoring. Ties break by ADP (lower first).
 *
 * Projection resolution chain (spec): market projection → user override →
 * resolved projection → value engine. The user's per-player fantasy-point
 * override (from the active Draft Profile) SHORT-CIRCUITS the stat-based
 * calculation — provider datasets are never mutated. Pass `pointOverrides`
 * explicitly to keep this pure (tests, forecasts); it defaults to the active
 * profile's overrides so live tools pick up edits automatically.
 */
export function computePlayerValues(
  players: readonly ValueInput[],
  league: League,
  pointOverrides: ReadonlyMap<string, number> = getProjectionOverrides(),
): Map<string, PlayerValue> {
  const scored = players.map((p) => ({
    playerId: p.playerId,
    position: p.position.toUpperCase(),
    adp: p.adp,
    fantasyPoints:
      pointOverrides.get(p.playerId) ??
      calculateFantasyPoints(getActiveProjection(p).stats, league, p.position),
  }));

  scored.sort(
    (a, b) => b.fantasyPoints - a.fantasyPoints || a.adp - b.adp,
  );

  const values = new Map<string, PlayerValue>();
  const positionCounts = new Map<string, number>();
  scored.forEach((p, i) => {
    const posRank = (positionCounts.get(p.position) ?? 0) + 1;
    positionCounts.set(p.position, posRank);
    values.set(p.playerId, {
      playerId: p.playerId,
      fantasyPoints: p.fantasyPoints,
      overallRank: i + 1,
      positionalRank: posRank,
    });
  });
  return values;
}
