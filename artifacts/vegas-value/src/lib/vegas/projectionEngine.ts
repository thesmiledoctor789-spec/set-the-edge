// Vegas Projection Engine (pure).
//
// For each player: take the CONSENSUS sportsbook prop lines, map them to
// normalized ProjectionStats, and fill any stat the market lacks with the
// SELECTED platform's projected stat — but ONLY when that platform genuinely
// provides the stat. The fallback happens at the STAT level, never at the
// player level, and NEVER by inventing a zero.
//
// A stat's final value is therefore one of:
//   (a) Vegas consensus            → source 'vegas'
//   (b) a genuinely-present platform projected stat → 'platform_fallback'
//   (c) neither                    → 'unavailable' (omitted from stats)
//
// Fantasy points are computed over the AVAILABLE stats only, and coverage
// (available vs total scoring-relevant stats for the position) is exposed so
// the UI can surface reduced confidence (e.g. "7/8 stats").
import type { League } from "@/lib/scoring/league";
import { calculateFantasyPoints } from "@/lib/scoring/fantasyPoints";
import {
  scoringStatsForPosition,
  type PartialProjectionStats,
  type ProjectionStats,
} from "@/lib/scoring/types";
import type { MarketKey, PropsPlayer } from "@/lib/props/propsModels";

export type StatSource = "vegas" | "platform_fallback" | "unavailable";

/** Which ProjectionStats field each market key maps to. */
export const MARKET_TO_STAT: Record<MarketKey, keyof ProjectionStats> = {
  passYds: "passingYards",
  passTds: "passingTds",
  passInts: "interceptions",
  passAtt: "passingAttempts",
  passComp: "completions",
  rushAtt: "rushingAttempts",
  rushYds: "rushingYards",
  rushTds: "rushingTds",
  receptions: "receptions",
  recTargets: "receivingTargets",
  recYds: "receivingYards",
  recTds: "receivingTds",
};

export interface VegasProjection {
  playerKey: string;
  name: string;
  position: string;
  nflTeam: string;
  /** Merged stat line — only AVAILABLE stats are present (absent = unavailable). */
  stats: PartialProjectionStats;
  /** Per-stat source tag for every ProjectionStats field. */
  statSources: Record<keyof ProjectionStats, StatSource>;
  /** Fantasy points under the given league scoring (over available stats). */
  fantasyPoints: number;
  coverage: {
    /** # of scoring-relevant stats (for the position) sourced from Vegas. */
    vegasStatCount: number;
    /** # of scoring-relevant stats filled from platform projections. */
    fallbackStatCount: number;
    /** # of scoring-relevant stats that are unavailable (not invented). */
    unavailableStatCount: number;
    /** Total scoring-relevant stats for the player's position. */
    scoringStatCount: number;
  };
}

export interface VegasProjectionInput {
  playerKey: string;
  name: string;
  position: string;
  nflTeam: string;
  /** Sportsbook markets for this player (may be a subset of stats). */
  props: PropsPlayer["markets"];
  /**
   * SELECTED platform's projected stat line (stat-level fallback source).
   * PARTIAL: only genuinely-present fields should be set. An absent field is
   * unavailable — it must NOT be treated as zero.
   */
  platformStats: PartialProjectionStats;
}

const ALL_STAT_KEYS: (keyof ProjectionStats)[] = [
  "passingYards",
  "passingTds",
  "interceptions",
  "passingAttempts",
  "completions",
  "rushingAttempts",
  "rushingYards",
  "rushingTds",
  "receptions",
  "receivingTargets",
  "receivingYards",
  "receivingTds",
  "fumblesLost",
];

/**
 * Build a Vegas projection for one player. Markets present in `props` win at
 * the stat level; every other stat is filled from `platformStats` ONLY where
 * that platform genuinely provides it. Stats present in neither source are
 * marked 'unavailable' and omitted from the merged stat line.
 */
export function buildVegasProjection(
  input: VegasProjectionInput,
  league: League,
): VegasProjection {
  const stats: PartialProjectionStats = {};
  const statSources = {} as Record<keyof ProjectionStats, StatSource>;

  // 1. Platform fallback: only for fields the platform GENUINELY provides.
  for (const key of ALL_STAT_KEYS) {
    const value = input.platformStats[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      stats[key] = value;
      statSources[key] = "platform_fallback";
    } else {
      statSources[key] = "unavailable";
    }
  }

  // 2. Vegas consensus overrides wherever a market exists.
  for (const [market, statField] of Object.entries(MARKET_TO_STAT) as [
    MarketKey,
    keyof ProjectionStats,
  ][]) {
    const consensus = input.props[market];
    if (consensus && Number.isFinite(consensus.consensus)) {
      stats[statField] = consensus.consensus;
      statSources[statField] = "vegas";
    }
  }

  // 3. Coverage is measured over the scoring-relevant stats for the POSITION.
  const scoringStats = scoringStatsForPosition(input.position);
  let vegasStatCount = 0;
  let fallbackStatCount = 0;
  let unavailableStatCount = 0;
  for (const key of scoringStats) {
    const src = statSources[key];
    if (src === "vegas") vegasStatCount++;
    else if (src === "platform_fallback") fallbackStatCount++;
    else unavailableStatCount++;
  }

  return {
    playerKey: input.playerKey,
    name: input.name,
    position: input.position,
    nflTeam: input.nflTeam,
    stats,
    statSources,
    fantasyPoints: calculateFantasyPoints(stats, league, input.position),
    coverage: {
      vegasStatCount,
      fallbackStatCount,
      unavailableStatCount,
      scoringStatCount: scoringStats.length,
    },
  };
}
