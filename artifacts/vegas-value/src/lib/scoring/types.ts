// Shared projection stat types. Raw projected statistics are stored
// separately from fantasy points — points are always derived from these
// stats plus the league's scoring settings (see scoring/fantasyPoints.ts).
// Copied/adapted from artifacts/redraft/src/lib/projections/types.ts.

/** Raw projected season statistics for a player. */
export interface ProjectionStats {
  passingYards: number;
  passingTds: number;
  interceptions: number;
  passingAttempts: number;
  completions: number;
  rushingAttempts: number;
  rushingYards: number;
  rushingTds: number;
  receptions: number;
  receivingTargets: number;
  receivingYards: number;
  receivingTds: number;
  fumblesLost: number;
}

/**
 * A partial stat line where an ABSENT key means the stat is genuinely
 * unavailable in the source data (NOT zero). Platform adapters must only set
 * fields the feed actually returned; consumers must never coerce a missing key
 * to 0 (that would invent data). A present key of `0` is a real zero.
 */
export type PartialProjectionStats = Partial<ProjectionStats>;

/**
 * Scoring-relevant stats per position — the fields that can produce fantasy
 * points for a player at that position. Used for coverage math ("7/8 stats")
 * and to decide which stats matter when a market/projection is missing.
 */
export const SCORING_STATS_BY_POSITION: Record<string, (keyof ProjectionStats)[]> = {
  QB: ["passingYards", "passingTds", "interceptions", "rushingYards", "rushingTds", "fumblesLost"],
  RB: ["rushingYards", "rushingTds", "receptions", "receivingYards", "receivingTds", "fumblesLost"],
  WR: ["rushingYards", "rushingTds", "receptions", "receivingYards", "receivingTds", "fumblesLost"],
  TE: ["receptions", "receivingYards", "receivingTds", "fumblesLost"],
};

/** Scoring-relevant stats for a position (empty if the position is unknown). */
export function scoringStatsForPosition(position: string): (keyof ProjectionStats)[] {
  return SCORING_STATS_BY_POSITION[position.toUpperCase()] ?? [];
}

export const EMPTY_PROJECTION_STATS: ProjectionStats = {
  passingYards: 0,
  passingTds: 0,
  interceptions: 0,
  passingAttempts: 0,
  completions: 0,
  rushingAttempts: 0,
  rushingYards: 0,
  rushingTds: 0,
  receptions: 0,
  receivingTargets: 0,
  receivingYards: 0,
  receivingTds: 0,
  fumblesLost: 0,
};
