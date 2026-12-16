// Shared projection types. Raw projected statistics are stored separately
// from fantasy points — points are always derived from these stats plus the
// league's scoring settings (see lib/scoring/fantasyPoints.ts).

/** Raw projected season statistics for a player. */
export interface ProjectionStats {
  passingYards: number;
  passingTds: number;
  interceptions: number;
  rushingAttempts: number;
  rushingYards: number;
  rushingTds: number;
  receptions: number;
  receivingYards: number;
  receivingTds: number;
  fumblesLost: number;
}

/**
 * A projection from a specific provider. `source` identifies the provider
 * (e.g. "Set the Edge Mock", "Sleeper", a Vegas-based model, a blend) so
 * providers can be swapped without touching downstream consumers.
 */
export interface ProjectionSource {
  source: string;
  stats: ProjectionStats;
}

export const EMPTY_PROJECTION_STATS: ProjectionStats = {
  passingYards: 0,
  passingTds: 0,
  interceptions: 0,
  rushingAttempts: 0,
  rushingYards: 0,
  rushingTds: 0,
  receptions: 0,
  receivingYards: 0,
  receivingTds: 0,
  fumblesLost: 0,
};
