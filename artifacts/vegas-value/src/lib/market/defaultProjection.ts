// Default per-stat projections — deterministic projection scaled down from an
// elite reference season by positional rank. Copied/adapted from
// artifacts/redraft/src/lib/projections/projectionService.ts
// (buildMockProjection + REFERENCE_STATS + DECAY), extended to the wider
// ProjectionStats shape Vegas Value uses (passing attempts, completions,
// targets). This is ONLY the STAT-LEVEL fallback source when a selected
// platform lacks a projection — it is NOT an ADP source and is never exposed
// as a comparable platform.
import type { PartialProjectionStats, ProjectionStats } from "@/lib/scoring/types";

/** Reference stat lines for an elite (rank-1) season at each position. */
const REFERENCE_STATS: Record<string, Partial<ProjectionStats>> = {
  QB: {
    passingYards: 4700,
    passingTds: 36,
    interceptions: 11,
    passingAttempts: 580,
    completions: 385,
    rushingAttempts: 70,
    rushingYards: 420,
    rushingTds: 4,
    fumblesLost: 3,
  },
  RB: {
    rushingAttempts: 300,
    rushingYards: 1400,
    rushingTds: 12,
    receptions: 60,
    receivingTargets: 78,
    receivingYards: 460,
    receivingTds: 2,
    fumblesLost: 2,
  },
  WR: {
    rushingAttempts: 6,
    rushingYards: 40,
    receptions: 105,
    receivingTargets: 150,
    receivingYards: 1450,
    receivingTds: 10,
    fumblesLost: 1,
  },
  TE: {
    receptions: 90,
    receivingTargets: 120,
    receivingYards: 1050,
    receivingTds: 8,
    fumblesLost: 1,
  },
};

/** How quickly production falls off by positional rank (per position). */
const DECAY: Record<string, { perRank: number; floor: number }> = {
  QB: { perRank: 0.028, floor: 0.45 },
  RB: { perRank: 0.022, floor: 0.2 },
  WR: { perRank: 0.016, floor: 0.2 },
  TE: { perRank: 0.045, floor: 0.25 },
};

/**
 * Deterministic Set the Edge projection for a player, scaled down from an elite
 * reference season by positional rank (1 = best at the position).
 */
export function buildDraftIQuProjection(
  position: string,
  positionalRank: number,
): PartialProjectionStats {
  const pos = position.toUpperCase();
  const ref = REFERENCE_STATS[pos] ?? {};
  const decay = DECAY[pos] ?? { perRank: 0.02, floor: 0.2 };
  const scale = Math.max(decay.floor, 1 - decay.perRank * (positionalRank - 1));

  // Only stats defined in the reference line are projected — every other stat
  // stays ABSENT (unavailable), never zero-filled.
  const stats: PartialProjectionStats = {};
  for (const key of Object.keys(ref) as (keyof ProjectionStats)[]) {
    const value = (ref[key] ?? 0) * scale;
    stats[key] =
      key === "interceptions" || key === "fumblesLost"
        ? Math.max(0, Math.round((ref[key] ?? 0) * (0.6 + 0.4 * scale)))
        : Math.round(value);
  }
  return stats;
}
