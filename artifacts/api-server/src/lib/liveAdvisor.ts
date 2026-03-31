/**
 * liveAdvisor.ts
 * Smart pick-by-pick advisor that wraps filterEngine with auto-broadening,
 * per-option composition lookups, and phase switching (round-specific → composition-guide).
 */

import type { FilterCondition, PickForFilter } from "./filterEngine.js";
import {
  applyFilters,
  applyFiltersWithCompositions,
  picksToConditions,
  hypotheticalCondition,
} from "./filterEngine.js";

// ─── Constants ───────────────────────────────────────────────────────────────

const BASELINE = 16.67;
const STRONG_SAMPLE  = 2000;
const MODERATE_SAMPLE = 500;
const LOW_SAMPLE      = 200;
const ROUND_SPECIFIC_MAX = 12;   // switch to composition-guide after this round

type Position = "QB" | "RB" | "WR" | "TE";
const POSITIONS: Position[] = ["QB", "RB", "WR", "TE"];

// ─── Types ───────────────────────────────────────────────────────────────────

export interface NextPickOption {
  position: Position;
  advanceRate: number;
  delta: number;           // vs 16.7% baseline
  deltaVsCurrent: number;  // vs filtered-population advance rate
  label: "Best" | "Good" | "Neutral" | "Caution" | "Avoid";
  sampleSize: number;
  sampleQuality: "strong" | "moderate" | "low" | "insufficient";
  topBuild: string;        // e.g. "1-5-9-2"
  topBuildAdvanceRate: number;
  compositionNeeded: { QB: number; RB: number; WR: number; TE: number };
}

export interface CompositionTarget {
  build: string;
  advanceRate: number;
  teams: number;
  currentCounts: { QB: number; RB: number; WR: number; TE: number };
  targetCounts:  { QB: number; RB: number; WR: number; TE: number };
  remaining:     { QB: number; RB: number; WR: number; TE: number };
  guidance: string;
}

export interface LiveAdvisorResponse {
  phase: "round-specific" | "composition-guide";
  filterMode: "exact" | "broadened";
  sampleQuality: "strong" | "moderate" | "low" | "insufficient";
  matchingTeams: number;
  currentAdvanceRate: number;
  baseline: number;
  nextPickOptions: NextPickOption[];
  compositionTarget?: CompositionTarget;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getSampleQuality(n: number): "strong" | "moderate" | "low" | "insufficient" {
  if (n >= STRONG_SAMPLE)   return "strong";
  if (n >= MODERATE_SAMPLE) return "moderate";
  if (n >= LOW_SAMPLE)      return "low";
  return "insufficient";
}

function assignLabel(rate: number, maxRate: number): "Best" | "Good" | "Neutral" | "Caution" | "Avoid" {
  if (rate === maxRate)       return "Best";
  const gap = maxRate - rate;
  if (gap <= 0.5)             return "Good";
  if (gap <= 2.0)             return "Neutral";
  if (gap <= 4.0)             return "Caution";
  return "Avoid";
}

/** Sum current position counts from picks made so far. */
function countsByPosition(picks: PickForFilter[]): Record<Position, number> {
  const c: Record<Position, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const p of picks) {
    const pos = p.position?.toUpperCase() as Position;
    if (pos in c) c[pos]++;
  }
  return c;
}

/**
 * Broaden conditions when sample is too small.
 * - Picks ≥4 rounds ago  → use lte with +2 slack
 * - Picks 2–3 rounds ago → use lte with +1 slack
 * - Picks 0–1 rounds ago → keep exact eq
 */
function broadenConditions(picks: PickForFilter[], currentRound: number): FilterCondition[] {
  const counts: Record<string, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  const conditions: FilterCondition[] = [];

  for (const pick of picks) {
    const pos = pick.position?.toUpperCase();
    if (!pos || !(pos in counts)) continue;
    counts[pos]++;
    const nth = counts[pos];
    const fieldKey = `${pos.toLowerCase()}${nth}_round`;

    const dist = currentRound - pick.round;
    let op: FilterCondition["op"] = "eq";
    let value = pick.round;

    if (dist >= 4) {
      op = "lte";
      value = Math.min(pick.round + 2, 18);
    } else if (dist >= 2) {
      op = "lte";
      value = Math.min(pick.round + 1, 18);
    }

    conditions.push({ field: fieldKey, op, value });
  }

  return conditions;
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

  // ── 1. Compute base conditions with optional broadening ──
  let conditions = picksToConditions(picks);
  let baseResult = applyFilters(conditions, seasons);
  let filterMode: "exact" | "broadened" = "exact";

  if (baseResult.count < MODERATE_SAMPLE && picks.length > 0) {
    const broadConds = broadenConditions(picks, currentRound);
    const broadResult = applyFilters(broadConds, seasons);
    if (broadResult.count >= LOW_SAMPLE) {
      conditions = broadConds;
      baseResult = broadResult;
      filterMode = "broadened";
    }
  }

  const baseRate = baseResult.count > 0 ? baseResult.advanceRate : BASELINE;
  const sampleQuality = getSampleQuality(baseResult.count);

  // ── 2. Composition-guide phase ──
  if (phase === "composition-guide") {
    const compResult = applyFiltersWithCompositions(conditions, seasons);
    const counts = countsByPosition(picks);

    const best = compResult.topCompositions
      .filter(c => (c.QB + c.RB + c.WR + c.TE) === totalRounds)
      .sort((a, b) => b.advanceRate - a.advanceRate)[0];

    let compositionTarget: CompositionTarget | undefined;
    if (best) {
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

      compositionTarget = {
        build: best.build,
        advanceRate: best.advanceRate,
        teams: best.teams,
        currentCounts: { QB: counts.QB, RB: counts.RB, WR: counts.WR, TE: counts.TE },
        targetCounts:  { QB: best.QB, RB: best.RB, WR: best.WR, TE: best.TE },
        remaining,
        guidance: parts.length > 0
          ? `Aim to draft ${parts.join(", ")} in your remaining picks.`
          : "You're on target — just pick the best available players.",
      };
    }

    return {
      phase,
      filterMode,
      sampleQuality,
      matchingTeams: baseResult.count,
      currentAdvanceRate: baseRate,
      baseline: BASELINE,
      nextPickOptions: [],
      compositionTarget,
    };
  }

  // ── 3. Round-specific phase: test each position as next pick ──
  const nextPickOptions: NextPickOption[] = [];

  for (const pos of POSITIONS) {
    const hyp = hypotheticalCondition(picks, pos, currentRound);
    const testConds = hyp ? [...conditions, hyp] : conditions;

    // Get advance rate for this hypothetical next pick
    const testResult = applyFilters(testConds, seasons);
    const optRate = testResult.count > 0 ? testResult.advanceRate : baseRate;

    // Get top build if this pick is taken
    const compResult = applyFiltersWithCompositions(testConds, seasons);
    const topComp = compResult.topCompositions
      .filter(c => (c.QB + c.RB + c.WR + c.TE) === totalRounds)
      .sort((a, b) => b.advanceRate - a.advanceRate)[0];

    // Composition still needed after this pick to reach the top build
    const hypotheticalCounts = countsByPosition([...picks, { position: pos, round: currentRound }]);
    const compositionNeeded: Record<Position, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
    if (topComp) {
      compositionNeeded.QB = Math.max(0, topComp.QB - hypotheticalCounts.QB);
      compositionNeeded.RB = Math.max(0, topComp.RB - hypotheticalCounts.RB);
      compositionNeeded.WR = Math.max(0, topComp.WR - hypotheticalCounts.WR);
      compositionNeeded.TE = Math.max(0, topComp.TE - hypotheticalCounts.TE);
    }

    nextPickOptions.push({
      position: pos,
      advanceRate: optRate,
      delta: parseFloat((optRate - BASELINE).toFixed(2)),
      deltaVsCurrent: parseFloat((optRate - baseRate).toFixed(2)),
      label: "Best", // filled in after all computed
      sampleSize: testResult.count,
      sampleQuality: getSampleQuality(testResult.count),
      topBuild: topComp ? topComp.build : "—",
      topBuildAdvanceRate: topComp ? topComp.advanceRate : 0,
      compositionNeeded,
    });
  }

  // Assign labels based on relative advance rates
  const maxRate = Math.max(...nextPickOptions.map(o => o.advanceRate));
  for (const opt of nextPickOptions) {
    opt.label = assignLabel(opt.advanceRate, maxRate);
  }

  // Sort: highest advance rate first
  nextPickOptions.sort((a, b) => b.advanceRate - a.advanceRate);

  return {
    phase,
    filterMode,
    sampleQuality,
    matchingTeams: baseResult.count,
    currentAdvanceRate: baseRate,
    baseline: BASELINE,
    nextPickOptions,
  };
}
