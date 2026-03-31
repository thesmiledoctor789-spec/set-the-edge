/**
 * liveAdvisor.ts
 * Smart pick-by-pick advisor with:
 * - 10K-team population floor for all advance rate displays
 * - Tiered filter broadening: exact → smart (first-of-pos + early rounds) → first-only → unconstrained
 * - Always-present recommended build target (best achievable given current picks)
 * - Build locking: target only changes if user exceeds a position's slot
 * - Phase switch to composition-guide after round 12
 */

import type { FilterCondition, PickForFilter } from "./filterEngine.js";
import {
  applyFilters,
  applyFiltersWithCompositions,
  picksToConditions,
  hypotheticalCondition,
  type CompositionResult,
} from "./filterEngine.js";

// ─── Constants ───────────────────────────────────────────────────────────────

const BASELINE = 16.67;
const POPULATION_FLOOR  = 10_000;  // minimum teams needed for displayed AR
const OPT_FALLBACK_FLOOR = 1_000;  // below this per-option, fall back to base rate
const ROUND_SPECIFIC_MAX = 12;

type Position = "QB" | "RB" | "WR" | "TE";
const POSITIONS: Position[] = ["QB", "RB", "WR", "TE"];

// Fields tracked in the binary format
const KNOWN_ROUND_FIELDS = new Set([
  "wr1_round","wr2_round","wr3_round","wr4_round","wr5_round","wr6_round",
  "rb1_round","rb2_round","rb3_round","rb4_round","rb5_round","rb6_round",
  "qb1_round","qb2_round","qb3_round",
  "te1_round","te2_round","te3_round",
]);

// ─── Types ───────────────────────────────────────────────────────────────────

export type FilterMode = "exact" | "smart" | "first-only" | "unconstrained";

export interface NextPickOption {
  position: Position;
  advanceRate: number;
  delta: number;           // vs 16.7% baseline
  deltaVsCurrent: number;  // vs current-path reliable AR
  label: "Best" | "Good" | "Neutral" | "Caution" | "Avoid";
  sampleSize: number;
  topBuild: string;
  topBuildAdvanceRate: number;
  compositionNeeded: { QB: number; RB: number; WR: number; TE: number };
}

export interface RecommendedBuild {
  build: string;
  advanceRate: number;
  teams: number;
  currentCounts: { QB: number; RB: number; WR: number; TE: number };
  targetCounts:  { QB: number; RB: number; WR: number; TE: number };
  remaining:     { QB: number; RB: number; WR: number; TE: number };
  guidance: string;
  isOnTrack: boolean;     // all current counts fit within the target
}

export interface LiveAdvisorResponse {
  phase: "round-specific" | "composition-guide";
  filterMode: FilterMode;
  matchingTeams: number;
  currentAdvanceRate: number;
  baseline: number;
  recommendedBuild: RecommendedBuild | null;
  nextPickOptions: NextPickOption[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function assignLabel(rate: number, maxRate: number): "Best" | "Good" | "Neutral" | "Caution" | "Avoid" {
  if (rate === maxRate)     return "Best";
  const gap = maxRate - rate;
  if (gap <= 0.5)           return "Good";
  if (gap <= 2.0)           return "Neutral";
  if (gap <= 4.0)           return "Caution";
  return "Avoid";
}

function countsByPosition(picks: PickForFilter[]): Record<Position, number> {
  const c: Record<Position, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const p of picks) {
    const pos = p.position?.toUpperCase() as Position;
    if (pos in c) c[pos]++;
  }
  return c;
}

// ─── Tiered condition builders ────────────────────────────────────────────────

/**
 * "Smart" conditions — keeps the picks that matter most for predicting outcomes:
 *   • First of each position (WR1, RB1, QB1, TE1): always exact — round matters a lot
 *   • Round ≤ 6, positional rank ≤ 3: exact
 *   • Round 7–9, positional rank ≤ 2: broadened to lte+2
 *   • Everything else: omitted (late WR8 round doesn't change outcome much)
 */
function buildSmartConditions(picks: PickForFilter[]): FilterCondition[] {
  const counts: Record<string, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  const conditions: FilterCondition[] = [];

  for (const pick of picks) {
    const pos = pick.position?.toUpperCase();
    if (!pos || !(pos in counts)) continue;
    counts[pos]++;
    const nth = counts[pos];
    const field = `${pos.toLowerCase()}${nth}_round`;
    if (!KNOWN_ROUND_FIELDS.has(field)) continue;

    const isFirst     = nth === 1;
    const isEarly     = pick.round <= 6;
    const isMid       = pick.round >= 7 && pick.round <= 9;

    if (isFirst || (isEarly && nth <= 3)) {
      conditions.push({ field, op: "eq", value: pick.round });
    } else if (isMid && nth <= 2) {
      conditions.push({ field, op: "lte", value: Math.min(pick.round + 2, 18) });
    }
    // Rounds 10+ for non-first picks: omitted
  }
  return conditions;
}

/** Only the first of each position taken — widest informative filter. */
function buildFirstOnlyConditions(picks: PickForFilter[]): FilterCondition[] {
  const seen = new Set<string>();
  const conditions: FilterCondition[] = [];
  for (const pick of picks) {
    const pos = pick.position?.toUpperCase();
    if (!pos || seen.has(pos)) continue;
    seen.add(pos);
    const field = `${pos.toLowerCase()}1_round`;
    if (!KNOWN_ROUND_FIELDS.has(field)) continue;
    conditions.push({ field, op: "eq", value: pick.round });
  }
  return conditions;
}

// ─── Reliable-condition resolver ──────────────────────────────────────────────

/** Return the tightest set of conditions that still yields ≥ POPULATION_FLOOR teams. */
function getReliableConditions(picks: PickForFilter[], seasons?: string[]): {
  conditions: FilterCondition[];
  count: number;
  advanceRate: number;
  filterMode: FilterMode;
} {
  if (picks.length === 0) {
    const r = applyFilters([], seasons);
    return { conditions: [], count: r.count, advanceRate: r.advanceRate, filterMode: "unconstrained" };
  }

  // 1. Exact
  const exactConds  = picksToConditions(picks);
  const exactResult = applyFilters(exactConds, seasons);
  if (exactResult.count >= POPULATION_FLOOR) {
    return { conditions: exactConds, count: exactResult.count,
             advanceRate: exactResult.advanceRate, filterMode: "exact" };
  }

  // 2. Smart — first-of-pos + early rounds
  const smartConds = buildSmartConditions(picks);
  if (smartConds.length > 0) {
    const smartResult = applyFilters(smartConds, seasons);
    if (smartResult.count >= POPULATION_FLOOR) {
      return { conditions: smartConds, count: smartResult.count,
               advanceRate: smartResult.advanceRate, filterMode: "smart" };
    }
  }

  // 3. First of each position only
  const firstConds = buildFirstOnlyConditions(picks);
  if (firstConds.length > 0) {
    const firstResult = applyFilters(firstConds, seasons);
    if (firstResult.count >= POPULATION_FLOOR) {
      return { conditions: firstConds, count: firstResult.count,
               advanceRate: firstResult.advanceRate, filterMode: "first-only" };
    }
  }

  // 4. Unconstrained — fall back to overall baseline
  const full = applyFilters([], seasons);
  return { conditions: [], count: full.count, advanceRate: BASELINE, filterMode: "unconstrained" };
}

// ─── Best achievable build ────────────────────────────────────────────────────

function buildRecommendedBuild(
  topComps: CompositionResult[],
  counts: Record<Position, number>,
  totalRounds: number,
): RecommendedBuild | null {
  // Filter to builds that are: achievable (≥ current counts in each slot) and total == totalRounds
  const achievable = topComps
    .filter(c =>
      c.QB >= counts.QB && c.RB >= counts.RB &&
      c.WR >= counts.WR && c.TE >= counts.TE &&
      (c.QB + c.RB + c.WR + c.TE) === totalRounds
    )
    .sort((a, b) => b.advanceRate - a.advanceRate);

  const best = achievable[0];
  if (!best) return null;

  const remaining: Record<Position, number> = {
    QB: Math.max(0, best.QB - counts.QB),
    RB: Math.max(0, best.RB - counts.RB),
    WR: Math.max(0, best.WR - counts.WR),
    TE: Math.max(0, best.TE - counts.TE),
  };

  const parts: string[] = [];
  if (remaining.QB > 0) parts.push(`${remaining.QB} more QB`);
  if (remaining.RB > 0) parts.push(`${remaining.RB} more RB`);
  if (remaining.WR > 0) parts.push(`${remaining.WR} more WR`);
  if (remaining.TE > 0) parts.push(`${remaining.TE} more TE`);

  const isOnTrack =
    counts.QB <= best.QB && counts.RB <= best.RB &&
    counts.WR <= best.WR && counts.TE <= best.TE;

  return {
    build: best.build,
    advanceRate: best.advanceRate,
    teams: best.teams,
    currentCounts: { QB: counts.QB, RB: counts.RB, WR: counts.WR, TE: counts.TE },
    targetCounts:  { QB: best.QB,   RB: best.RB,   WR: best.WR,   TE: best.TE   },
    remaining,
    guidance: parts.length > 0
      ? `Draft ${parts.join(", ")} to hit your ${best.build} target.`
      : "You've hit the target — keep selecting the best available players.",
    isOnTrack,
  };
}

// ─── Main export ─────────────────────────────────────────────────────────────

export function computeLiveAdvisor(
  picks: PickForFilter[],
  currentRound: number,
  totalRounds: number,
  seasons?: string[],
): LiveAdvisorResponse {
  const phase: "round-specific" | "composition-guide" =
    currentRound <= ROUND_SPECIFIC_MAX ? "round-specific" : "composition-guide";

  const counts = countsByPosition(picks);

  // ── 1. Get reliable base conditions (≥ 10K teams) ──
  const { conditions: reliableConds, count: reliableCount, advanceRate: reliableRate, filterMode } =
    getReliableConditions(picks, seasons);

  // ── 2. Always compute the best achievable build from the reliable population ──
  const compResult = applyFiltersWithCompositions(reliableConds, seasons);
  const recommendedBuild = buildRecommendedBuild(compResult.topCompositions, counts, totalRounds);

  // ── 3. Composition-guide phase (rounds 13+): just return build target ──
  if (phase === "composition-guide") {
    return {
      phase,
      filterMode,
      matchingTeams: reliableCount,
      currentAdvanceRate: reliableRate,
      baseline: BASELINE,
      recommendedBuild,
      nextPickOptions: [],
    };
  }

  // ── 4. Round-specific: test each position as next pick ──
  const rawOptions: NextPickOption[] = [];

  for (const pos of POSITIONS) {
    const hyp = hypotheticalCondition(picks, pos, currentRound);
    // Use reliable conditions as base so we have a meaningful starting population
    const testConds = hyp ? [...reliableConds, hyp] : reliableConds;
    const testResult = applyFilters(testConds, seasons);

    // If option-level count drops below fallback floor, use the base reliable rate
    // (no meaningful differentiation at that point — the AR will be close to base)
    const hasEnoughForOption = testResult.count >= OPT_FALLBACK_FLOOR;
    const optRate = hasEnoughForOption
      ? testResult.advanceRate
      : reliableRate;

    // Get best achievable build for this hypothetical pick
    const hypotheticalCounts = countsByPosition([...picks, { position: pos, round: currentRound }]);
    let optTopBuild = "—";
    let optTopBuildAR = 0;
    let compositionNeeded: Record<Position, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };

    if (hasEnoughForOption) {
      const optCompResult = applyFiltersWithCompositions(testConds, seasons);
      const optBuild = buildRecommendedBuild(optCompResult.topCompositions, hypotheticalCounts, totalRounds);
      if (optBuild) {
        optTopBuild = optBuild.build;
        optTopBuildAR = optBuild.advanceRate;
        compositionNeeded = optBuild.remaining;
      }
    } else if (recommendedBuild) {
      // Fall back to what the current recommended build says is still needed
      optTopBuild = recommendedBuild.build;
      optTopBuildAR = recommendedBuild.advanceRate;
      compositionNeeded = {
        QB: Math.max(0, recommendedBuild.targetCounts.QB - hypotheticalCounts.QB),
        RB: Math.max(0, recommendedBuild.targetCounts.RB - hypotheticalCounts.RB),
        WR: Math.max(0, recommendedBuild.targetCounts.WR - hypotheticalCounts.WR),
        TE: Math.max(0, recommendedBuild.targetCounts.TE - hypotheticalCounts.TE),
      };
    }

    rawOptions.push({
      position: pos,
      advanceRate: parseFloat(optRate.toFixed(2)),
      delta: parseFloat((optRate - BASELINE).toFixed(2)),
      deltaVsCurrent: parseFloat((optRate - reliableRate).toFixed(2)),
      label: "Best", // assigned below
      sampleSize: testResult.count,
      topBuild: optTopBuild,
      topBuildAdvanceRate: optTopBuildAR,
      compositionNeeded,
    });
  }

  // Assign labels relative to the best option
  const maxRate = Math.max(...rawOptions.map(o => o.advanceRate));
  for (const opt of rawOptions) {
    opt.label = assignLabel(opt.advanceRate, maxRate);
  }

  rawOptions.sort((a, b) => b.advanceRate - a.advanceRate);

  return {
    phase,
    filterMode,
    matchingTeams: reliableCount,
    currentAdvanceRate: reliableRate,
    baseline: BASELINE,
    recommendedBuild,
    nextPickOptions: rawOptions,
  };
}
