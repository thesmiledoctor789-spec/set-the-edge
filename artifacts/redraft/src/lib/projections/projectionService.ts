// ProjectionEngine v1.0 — supplies default projections from a provider.
//
// The current provider is a deterministic mock that generates plausible raw
// season stats from a player's position and positional draft rank. Swapping
// in a real provider (Sleeper, a Vegas-based model, a blend) only means
// producing ProjectionSource objects with a different `source` — nothing
// downstream changes, because consumers only ever ask the projection
// resolver for the active projection.
import type { ProjectionSource, ProjectionStats } from "./types";
import { EMPTY_PROJECTION_STATS } from "./types";

export const PROJECTION_ENGINE_VERSION = "1.0.0";

export const MOCK_PROJECTION_SOURCE = "Set the Edge Mock";

/** Reference stat lines for an elite (rank-1) season at each position. */
const REFERENCE_STATS: Record<string, Partial<ProjectionStats>> = {
  QB: {
    passingYards: 4700,
    passingTds: 36,
    interceptions: 11,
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
    receivingYards: 460,
    receivingTds: 2,
    fumblesLost: 2,
  },
  WR: {
    rushingAttempts: 6,
    rushingYards: 40,
    receptions: 105,
    receivingYards: 1450,
    receivingTds: 10,
    fumblesLost: 1,
  },
  TE: {
    receptions: 90,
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
 * Deterministic mock projection for a player, scaled down from an elite
 * reference season by positional rank (1 = best at the position).
 */
export function buildMockProjection(
  position: string,
  positionalRank: number,
): ProjectionSource {
  const ref = REFERENCE_STATS[position.toUpperCase()] ?? {};
  const decay = DECAY[position.toUpperCase()] ?? { perRank: 0.02, floor: 0.2 };
  const scale = Math.max(
    decay.floor,
    1 - decay.perRank * (positionalRank - 1),
  );

  const stats: ProjectionStats = { ...EMPTY_PROJECTION_STATS };
  for (const key of Object.keys(ref) as (keyof ProjectionStats)[]) {
    const value = (ref[key] ?? 0) * scale;
    // Negative-play stats shrink slower than production stats.
    stats[key] =
      key === "interceptions" || key === "fumblesLost"
        ? Math.max(0, Math.round((ref[key] ?? 0) * (0.6 + 0.4 * scale)))
        : Math.round(value);
  }

  return { source: MOCK_PROJECTION_SOURCE, stats };
}

/**
 * Projection for a kicker or team defense. The shared ProjectionStats shape
 * (passing/rushing/receiving) has no category that applies to K/DST, and the
 * League scoring model carries no K/DST coefficients — so a stat-based
 * fantasy-point calculation is always 0 for these positions, by construction,
 * never NaN or undefined. We therefore return an all-zero, fully-populated
 * stat line so every downstream consumer (value engine, decision engine,
 * forecast, grade) reads a defined projection and handles K/DST cleanly.
 *
 * `rank` is accepted for parity with buildMockProjection (and to leave room
 * for a future K/DST-aware scoring model) but does not fabricate phantom
 * production in categories that don't apply to the position.
 */
export function buildKdstProjection(
  _position: string,
  _rank: number,
): ProjectionSource {
  return {
    source: MOCK_PROJECTION_SOURCE,
    stats: { ...EMPTY_PROJECTION_STATS },
  };
}
