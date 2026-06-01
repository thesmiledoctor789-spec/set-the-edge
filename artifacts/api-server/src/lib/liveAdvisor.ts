/**
 * liveAdvisor.ts
 * Smart pick-by-pick advisor with:
 * - 10K-team population floor for base AR displays
 * - Progressive broadening for per-option hypotheticals (fixes WR starvation bug)
 * - Minimum build requirements: QB≥2, RB≥3, WR≥5, TE≥2
 * - Labels based on delta vs 16.67% baseline (not vs each other)
 * - Always-present recommended build target
 */

import type { FilterCondition, PickForFilter } from "./filterEngine.js";
import {
  applyFilters,
  applyFiltersWithCompositions,
  picksToConditions,
  hypotheticalCondition,
  type CompositionResult,
} from "./filterEngine.js";
import { getCompositions } from "./bbmLookup.js";

// ─── Constants ───────────────────────────────────────────────────────────────

const BASELINE                = 16.67;
const POPULATION_FLOOR        = 5_000;   // minimum teams for base AR (composition analysis)
const PERSONALIZED_FLOOR      = 3_000;   // minimum teams for personalized AR display
const OPT_FLOOR               = 1_000;   // minimum teams for per-option AR
const ROUND_SPECIFIC_MAX      = 12;
const GENERIC_FILTER_MIN_PICKS = 8;      // don't enter generic mode before this many picks
const BEST_LABEL_MIN_SAMPLE_RATIO = 0.12; // option needs ≥12% of max-sample option to qualify for "Best"

// Per-option confidence tiers — how many historical teams back the AR shown on a
// pick card. Below MEDIUM the rate rests on a thin history and is flagged as such.
const OPTION_CONFIDENCE_HIGH   = 15_000;
const OPTION_CONFIDENCE_MEDIUM = 3_000;
function sampleConfidence(n: number): PickConfidence {
  if (n >= OPTION_CONFIDENCE_HIGH)   return "high";
  if (n >= OPTION_CONFIDENCE_MEDIUM) return "medium";
  return "low";
}

// Minimum composition requirements — builds must meet all criteria
const MIN_QB         = 2;
const MIN_RB         = 3;
const MIN_WR         = 5;
const MIN_TE         = 2;
const MIN_BUILD_TEAMS = 2500;   // builds with fewer historical teams excluded

type Position = "QB" | "RB" | "WR" | "TE";
const POSITIONS: Position[] = ["QB", "RB", "WR", "TE"];

const KNOWN_ROUND_FIELDS = new Set([
  "wr1_round","wr2_round","wr3_round","wr4_round","wr5_round","wr6_round",
  "rb1_round","rb2_round","rb3_round","rb4_round","rb5_round","rb6_round",
  "qb1_round","qb2_round","qb3_round",
  "te1_round","te2_round","te3_round",
]);

// ─── Types ───────────────────────────────────────────────────────────────────

export type FilterMode = "exact" | "smart" | "first-only" | "unconstrained";
export type PickLabel   = "Best" | "Above Average" | "Average" | "Below Average";
export type PickConfidence = "low" | "medium" | "high";

export interface NextPickOption {
  position: Position;
  advanceRate: number;
  delta: number;           // vs 16.67% baseline
  label: PickLabel;
  sampleSize: number;
  confidence: PickConfidence; // how thin the history behind this AR is
  topBuild: string;
  topBuildAdvanceRate: number;
  compositionNeeded: { QB: number; RB: number; WR: number; TE: number };
  reason: string;          // short explanation for the UI
}

export interface LockedExclusion {
  position: Position;
  lockedBuild: string;      // e.g. "2-6-8-2"
  lockedCount: number;      // count allowed by the locked build for this position
  currentCount: number;     // user's current count for this position
  reason: string;           // short explanation for the UI
}

export interface RecommendedBuild {
  build: string;
  advanceRate: number;
  teams: number;
  currentCounts: { QB: number; RB: number; WR: number; TE: number };
  targetCounts:  { QB: number; RB: number; WR: number; TE: number };
  remaining:     { QB: number; RB: number; WR: number; TE: number };
  guidance: string;
  isOnTrack: boolean;
}

export type QBPlan = "1QB" | "2QB" | "early" | "balanced" | "late" | "punt" | "open";
export type RBPlan = "zero" | "hero" | "balanced" | "anchor" | "open";
export type WRPlan = "heavy" | "balanced" | "robust" | "open";
export type TEPlan = "elite" | "balanced" | "late" | "punt" | "open";

export interface ManualConstraints {
  positionFloors?:  Partial<Record<Position, number>>;
  positionCeilings?: Partial<Record<Position, number>>;
  qbPlan?: QBPlan;
  rbPlan?: RBPlan;
  wrPlan?: WRPlan;
  tePlan?: TEPlan;
  // Legacy round-deadline shortcuts (still honored for back-compat).
  qb2ByRound?: number;
  te1ByRound?: number;
}

/**
 * Strategy presets per position. Each rule resolves to:
 *   floor / ceiling   — composition-level count constraint
 *   firstByRound      — soft deadline: 1st of this position by round R (warning only)
 *   earliestRound     — hard constraint: cannot draft this position before round R
 *
 * Combos compose because each plan only touches its own position.
 */
type PlanRule = {
  floor?: number;
  ceiling?: number;
  firstByRound?: number;
  earliestRound?: number;
  label: string;
};
const PLAN_RULES: Record<Position, Record<string, PlanRule>> = {
  QB: {
    "1QB":     { floor: 1, ceiling: 1, label: "1 QB" },
    "2QB":     { floor: 2, ceiling: 3, label: "2 QB" },
    early:     { floor: 1, firstByRound: 6, label: "Early QB" },
    balanced:  { floor: 1, ceiling: 2, label: "Balanced QB" },
    late:      { floor: 1, earliestRound: 9, label: "Late QB" },
    punt:      { floor: 1, earliestRound: 13, label: "Punt QB" },
  },
  RB: {
    hero:      { floor: 3, firstByRound: 2, label: "Hero RB" },
    balanced:  { floor: 3, ceiling: 5, label: "Balanced RB" },
    zero:      { ceiling: 4, earliestRound: 5, label: "Zero RB" },
    anchor:    { floor: 4, label: "Anchor RB" },
  },
  WR: {
    heavy:     { floor: 8, label: "WR Heavy" },
    balanced:  { floor: 6, label: "Balanced WR" },
    robust:    { floor: 5, label: "Robust WR" },
  },
  TE: {
    elite:     { floor: 1, firstByRound: 3, label: "Elite TE" },
    balanced:  { floor: 1, ceiling: 2, label: "Balanced TE" },
    late:      { floor: 1, earliestRound: 10, label: "Late TE" },
    punt:      { floor: 1, earliestRound: 13, label: "Punt TE" },
  },
};

export interface AdvisorOptions {
  mode?: "auto" | "manual";
  targetBuild?: string;                  // "QB-RB-WR-TE", e.g. "2-4-9-3"
  manualConstraints?: ManualConstraints;
}

export interface LiveAdvisorResponse {
  phase: "round-specific" | "composition-guide";
  filterMode: FilterMode;
  matchingTeams: number;
  currentAdvanceRate: number;
  baseline: number;
  isGenericFiltering: boolean;
  recommendedBuild: RecommendedBuild | null;
  topBuilds: RecommendedBuild[];
  buildMatchingTeams: number;
  nextPickOptions: NextPickOption[];
  // ── Rework additions ───────────────────────────────────────────────────────
  mode: "auto" | "manual";
  committedTarget: string | null;        // build string the engine is defending
  autoLocked: boolean;                   // true when only one viable build remains (no user lock needed)
  retargeted: boolean;                   // true if user's previous targetBuild was unreachable
  sampleTooSmall: boolean;               // buildMatchingTeams < MIN_BUILD_TEAMS
  lotteryBuild: RecommendedBuild | null; // highest-AR outlier when sample is thin
  manualWarning: string | null;          // populated when manual constraints emptied cohort
  lockedExclusions: LockedExclusion[];   // positions hidden because locked build's count is full
}

// ─── Labeling ─────────────────────────────────────────────────────────────────
// "Best" is exclusively the highest-AR option. Everything else is rated vs baseline.

function assignLabel(rate: number, maxRate: number): PickLabel {
  if (rate >= maxRate) return "Best";      // only the top option gets Best
  const d = rate - BASELINE;
  if (d >= 0.5)  return "Above Average";
  if (d >= -0.5) return "Average";
  return "Below Average";
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function countsByPosition(picks: PickForFilter[]): Record<Position, number> {
  const c: Record<Position, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const p of picks) {
    const pos = p.position?.toUpperCase() as Position;
    if (pos in c) c[pos]++;
  }
  return c;
}

function meetsMinimums(c: CompositionResult): boolean {
  return c.QB >= MIN_QB && c.RB >= MIN_RB && c.WR >= MIN_WR && c.TE >= MIN_TE
      && c.teams >= MIN_BUILD_TEAMS;
}

/**
 * Fallback: build CompositionResult[] from the global BBM composition lookup
 * for the given pick counts. Used when filter-based topCompositions don't contain
 * any achievable build (e.g. extreme rosters like 3 early QBs).
 */
function getGlobalFallbackCompositions(counts: Record<Position, number>, totalRounds: number): CompositionResult[] {
  return getCompositions(100)
    .filter(c =>
      c.QB >= counts.QB && c.RB >= counts.RB &&
      c.WR >= counts.WR && c.TE >= counts.TE &&
      (c.QB + c.RB + c.WR + c.TE) === totalRounds
    )
    .map(c => ({
      QB: c.QB, RB: c.RB, WR: c.WR, TE: c.TE,
      build: `${c.QB}-${c.RB}-${c.WR}-${c.TE}`,
      teams:       c.r1_teams ?? 0,
      advancing:   0,
      advanceRate: c.r1_advance_rate ?? 0,
    }));
}

// ─── Condition builders ───────────────────────────────────────────────────────

/**
 * Smart: first-of-each-position (exact) + early rounds ≤6 rank ≤3 (exact)
 *        + mid rounds 7-9 rank ≤2 (lte+2). Late/low-priority picks dropped.
 */
function buildSmartConditions(picks: PickForFilter[]): FilterCondition[] {
  const counts: Record<string, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  const conds: FilterCondition[] = [];

  for (const pick of picks) {
    const pos = pick.position?.toUpperCase();
    if (!pos || !(pos in counts)) continue;
    counts[pos]++;
    const nth   = counts[pos];
    const field = `${pos.toLowerCase()}${nth}_round`;
    if (!KNOWN_ROUND_FIELDS.has(field)) continue;

    const isFirst = nth === 1;
    const isEarly = pick.round <= 6;
    const isMid   = pick.round >= 7 && pick.round <= 9;

    if (isFirst || (isEarly && nth <= 3)) {
      conds.push({ field, op: "eq", value: pick.round });
    } else if (isMid && nth <= 2) {
      conds.push({ field, op: "lte", value: Math.min(pick.round + 2, 18) });
    }
  }
  return conds;
}

/** Only the first pick of each position taken so far. */
function buildFirstOnlyConditions(picks: PickForFilter[]): FilterCondition[] {
  const seen = new Set<string>();
  const conds: FilterCondition[] = [];
  for (const pick of picks) {
    const pos = pick.position?.toUpperCase();
    if (!pos || seen.has(pos)) continue;
    seen.add(pos);
    const field = `${pos.toLowerCase()}1_round`;
    if (!KNOWN_ROUND_FIELDS.has(field)) continue;
    conds.push({ field, op: "eq", value: pick.round });
  }
  return conds;
}

// ─── Reliable base conditions (≥ POPULATION_FLOOR) ───────────────────────────

function getReliableConditions(picks: PickForFilter[], seasons?: string[]): {
  conditions: FilterCondition[];
  smartConditions: FilterCondition[];
  firstOnlyConditions: FilterCondition[];
  count: number;
  advanceRate: number;
  filterMode: FilterMode;
} {
  const smartConds     = buildSmartConditions(picks);
  const firstOnlyConds = buildFirstOnlyConditions(picks);

  if (picks.length === 0) {
    const r = applyFilters([], seasons);
    return { conditions: [], smartConditions: [], firstOnlyConditions: [],
             count: r.count, advanceRate: r.advanceRate, filterMode: "unconstrained" };
  }

  // 1. Exact
  const exactConds  = picksToConditions(picks);
  const exactResult = applyFilters(exactConds, seasons);
  if (exactResult.count >= POPULATION_FLOOR) {
    return { conditions: exactConds, smartConditions: smartConds, firstOnlyConditions: firstOnlyConds,
             count: exactResult.count, advanceRate: exactResult.advanceRate, filterMode: "exact" };
  }

  // 2. Smart
  if (smartConds.length > 0) {
    const r = applyFilters(smartConds, seasons);
    if (r.count >= POPULATION_FLOOR) {
      return { conditions: smartConds, smartConditions: smartConds, firstOnlyConditions: firstOnlyConds,
               count: r.count, advanceRate: r.advanceRate, filterMode: "smart" };
    }
  }

  // 3. First-only
  if (firstOnlyConds.length > 0) {
    const r = applyFilters(firstOnlyConds, seasons);
    if (r.count >= POPULATION_FLOOR) {
      return { conditions: firstOnlyConds, smartConditions: smartConds, firstOnlyConditions: firstOnlyConds,
               count: r.count, advanceRate: r.advanceRate, filterMode: "first-only" };
    }
  }

  // 4. Unconstrained
  const full = applyFilters([], seasons);
  return { conditions: [], smartConditions: smartConds, firstOnlyConditions: firstOnlyConds,
           count: full.count, advanceRate: BASELINE, filterMode: "unconstrained" };
}

// ─── Per-option AR (mirrors post-pick computeLiveAdvisor logic exactly) ────────
// By simulating getReliableConditions with the hypothetical pick already made,
// the option card AR will always match the predicted AR shown after picking.

function getOptionRate(
  pos: Position,
  picks: PickForFilter[],
  currentRound: number,
  totalRounds: number,
  seasons?: string[],
): { rate: number; count: number } {
  const newPicks = [...picks, { position: pos, round: currentRound }];
  const {
    count: hypCount,
    advanceRate: hypRate,
    filterMode: hypMode,
    firstOnlyConditions: hypFirstOnly,
    smartConditions: hypSmart,
    conditions: hypConds,
  } = getReliableConditions(newPicks, seasons);

  // Mirror the isGenericFiltering logic from computeLiveAdvisor (same threshold)
  const isGeneric = hypMode === "unconstrained" && newPicks.length >= GENERIC_FILTER_MIN_PICKS;
  if (isGeneric) {
    const hypotheticalCounts = countsByPosition(newPicks);
    // Use per-pick personalized conditions so each position gets its own tailored filter —
    // prevents all options from sharing the same first-only conditions and returning
    // identical rates.
    const { conditions: persConds } = getPersonalizedConditions(newPicks, seasons);
    const compConds =
      persConds.length > 0      ? persConds
      : hypFirstOnly.length > 0 ? hypFirstOnly
      : hypSmart.length > 0     ? hypSmart
      : hypConds;
    const compResult = applyFiltersWithCompositions(compConds, seasons);
    // Personalized fallback: first-only or smart — never the full global baseline.
    const persFallbackConds =
      hypFirstOnly.length > 0 ? hypFirstOnly
      : hypSmart.length > 0   ? hypSmart
      : null;
    const fallbackComps = persFallbackConds
      ? applyFiltersWithCompositions(persFallbackConds, seasons).topCompositions
      : [];
    const build =
      buildRecommendedBuild(compResult.topCompositions, hypotheticalCounts, totalRounds) ??
      (fallbackComps.length > 0
        ? buildRecommendedBuild(fallbackComps, hypotheticalCounts, totalRounds)
        : null);
    if (build) return { rate: build.advanceRate, count: hypCount };
  }

  return { rate: hypRate, count: hypCount };
}

// ─── Best achievable build ────────────────────────────────────────────────────

function buildRecommendedBuild(
  topComps: CompositionResult[],
  counts: Record<Position, number>,
  totalRounds: number,
): RecommendedBuild | null {
  const isAchievable = (c: CompositionResult) =>
    c.QB >= counts.QB && c.RB >= counts.RB &&
    c.WR >= counts.WR && c.TE >= counts.TE &&
    (c.QB + c.RB + c.WR + c.TE) === totalRounds;

  // Try with minimums first, fall back to any achievable build if none qualify
  const withMin    = topComps.filter(c => isAchievable(c) && meetsMinimums(c));
  const withoutMin = topComps.filter(isAchievable);
  const candidates = (withMin.length > 0 ? withMin : withoutMin)
    .sort((a, b) => b.advanceRate - a.advanceRate);

  // Fallback: relax the totalRounds constraint — find any comp that satisfies current
  // pick counts and whose total <= totalRounds (achievable given remaining rounds).
  // This handles extreme rosters (e.g. 3 early QBs) where no standard top-N build
  // sums to exactly totalRounds but realistic builds still exist.
  const relaxedIsAchievable = (c: CompositionResult) =>
    c.QB >= counts.QB && c.RB >= counts.RB &&
    c.WR >= counts.WR && c.TE >= counts.TE &&
    (c.QB + c.RB + c.WR + c.TE) <= totalRounds;

  const withMinRelaxed    = topComps.filter(c => relaxedIsAchievable(c) && meetsMinimums(c));
  const withoutMinRelaxed = topComps.filter(relaxedIsAchievable);
  const relaxedCandidates = (withMinRelaxed.length > 0 ? withMinRelaxed : withoutMinRelaxed)
    .sort((a, b) => b.advanceRate - a.advanceRate);

  const best = candidates[0] ?? relaxedCandidates[0];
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

// Build a RecommendedBuild directly from a known CompositionResult (used when
// defending a committed target build across picks).
function buildFromComp(
  best: CompositionResult,
  counts: Record<Position, number>,
): RecommendedBuild {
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

// ─── Top N achievable builds ──────────────────────────────────────────────────

function buildTopAchievableBuilds(
  topComps: CompositionResult[],
  fallbackComps: CompositionResult[],
  counts: Record<Position, number>,
  totalRounds: number,
  n = 5,
): RecommendedBuild[] {
  const isAchievable = (c: CompositionResult) =>
    c.QB >= counts.QB && c.RB >= counts.RB &&
    c.WR >= counts.WR && c.TE >= counts.TE &&
    (c.QB + c.RB + c.WR + c.TE) === totalRounds;

  const relaxedIsAchievable = (c: CompositionResult) =>
    c.QB >= counts.QB && c.RB >= counts.RB &&
    c.WR >= counts.WR && c.TE >= counts.TE &&
    (c.QB + c.RB + c.WR + c.TE) <= totalRounds;

  // Primary: filter with min requirements
  const primary = [...topComps, ...fallbackComps]
    .filter(c => isAchievable(c) && meetsMinimums(c))
    .sort((a, b) => b.advanceRate - a.advanceRate);

  // Relaxed: drop minimums or relax totalRounds
  const relaxed = [...topComps, ...fallbackComps]
    .filter(isAchievable)
    .sort((a, b) => b.advanceRate - a.advanceRate);

  const veryRelaxed = [...topComps, ...fallbackComps]
    .filter(relaxedIsAchievable)
    .sort((a, b) => b.advanceRate - a.advanceRate);

  // De-duplicate by build string, prioritising primary > relaxed > veryRelaxed
  const seen = new Set<string>();
  const candidates: CompositionResult[] = [];
  for (const c of [...primary, ...relaxed, ...veryRelaxed]) {
    const key = `${c.QB}-${c.RB}-${c.WR}-${c.TE}`;
    if (!seen.has(key)) { seen.add(key); candidates.push(c); }
    if (candidates.length >= n) break;
  }

  return candidates.map(best => {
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
      build: `${best.QB}-${best.RB}-${best.WR}-${best.TE}`,
      advanceRate: best.advanceRate,
      teams: best.teams,
      currentCounts: { QB: counts.QB, RB: counts.RB, WR: counts.WR, TE: counts.TE },
      targetCounts:  { QB: best.QB,   RB: best.RB,   WR: best.WR,   TE: best.TE   },
      remaining,
      guidance: parts.length > 0
        ? `Draft ${parts.join(", ")} to hit your ${best.QB}-${best.RB}-${best.WR}-${best.TE} target.`
        : "You've hit the target — keep selecting the best available players.",
      isOnTrack,
    };
  });
}

// ─── Expected AR over reachable builds ───────────────────────────────────────
// Weighted average of AR over all builds reachable from `counts` summing to
// `totalRounds`, weighted by historical team count. This is the core fix for
// the "max-build outlier" bug — instead of recommending whichever hypothetical
// pick produces the single highest-AR build, score by the AR users *actually*
// experience across all the builds they could end up in.

function computeExpectedAR(
  topComps: CompositionResult[],
  counts: Record<Position, number>,
  totalRounds: number,
): number {
  const reachable = topComps.filter(c =>
    c.QB >= counts.QB && c.RB >= counts.RB &&
    c.WR >= counts.WR && c.TE >= counts.TE &&
    (c.QB + c.RB + c.WR + c.TE) === totalRounds,
  );
  if (reachable.length === 0) return 0;
  let totalTeams = 0;
  let weightedAR = 0;
  for (const c of reachable) {
    const w = c.teams || 0;
    totalTeams += w;
    weightedAR += w * (c.advanceRate || 0);
  }
  return totalTeams > 0 ? weightedAR / totalTeams : 0;
}

// Reproduces the post-pick headline AR computation (see "Headline rate" below)
// for an arbitrary pick list. Using this for both the headline and each per-option
// score guarantees the option card AR equals the headline the drafter sees *after*
// committing that pick — eliminating the option↔headline discontinuity — and keeps
// the rate honest by scoring over the same broadened cohort the headline uses
// (rather than a survivor-biased "[reliableConds + one hypothetical condition]" pool).
function computeConsistentHeadlineAR(
  picks: PickForFilter[],
  counts: Record<Position, number>,
  totalRounds: number,
  seasons?: string[],
): number {
  if (picks.length === 0) return BASELINE;
  const {
    conditions: relConds,
    firstOnlyConditions: foConds,
    smartConditions: smConds,
  } = getReliableConditions(picks, seasons);
  const { conditions: persConds, rate: persRate } = getPersonalizedConditions(picks, seasons);

  const compBaseConds = persConds.length > 0 ? persConds : relConds;
  const topComps = applyFiltersWithCompositions(compBaseConds, seasons).topCompositions;

  const fallbackConds =
    foConds.length > 0 ? foConds
    : smConds.length > 0 ? smConds
    : relConds.length > 0 ? relConds
    : null;
  const fbComps = fallbackConds
    ? applyFiltersWithCompositions(fallbackConds, seasons).topCompositions
    : [];

  const eAR = computeExpectedAR(topComps, counts, totalRounds);
  return eAR > 0
    ? eAR
    : (computeExpectedAR(fbComps, counts, totalRounds) || persRate);
}

// Highest single-AR achievable build — used for the "Lottery Ticket" feature
// when the personalized cohort sample is too thin for stable averaging.
function findLotteryBuild(
  topComps: CompositionResult[],
  fallbackComps: CompositionResult[],
  counts: Record<Position, number>,
  totalRounds: number,
): RecommendedBuild | null {
  const pool = [...topComps, ...fallbackComps]
    .filter(c =>
      c.QB >= counts.QB && c.RB >= counts.RB &&
      c.WR >= counts.WR && c.TE >= counts.TE &&
      (c.QB + c.RB + c.WR + c.TE) === totalRounds,
    )
    .sort((a, b) => b.advanceRate - a.advanceRate);
  const best = pool[0];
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
  return {
    build: best.build,
    advanceRate: best.advanceRate,
    teams: best.teams,
    currentCounts: { ...counts },
    targetCounts:  { QB: best.QB, RB: best.RB, WR: best.WR, TE: best.TE },
    remaining,
    guidance: parts.length > 0
      ? `Lottery ticket: draft ${parts.join(", ")} to chase the ${best.build} ceiling.`
      : "Lottery ticket build complete.",
    isOnTrack: true,
  };
}

// ─── Manual constraints ───────────────────────────────────────────────────────
// Translate user-specified position floors/ceilings into post-filter predicates
// over CompositionResults. We do NOT push these into the FilterCondition cascade
// because the historical-pick filters are round-anchored, not count-anchored.
// Instead, after we compute topCompositions we restrict to those that match.

// Resolve plan-based + raw constraints into effective floors/ceilings/round rules.
// "open" or unset means no constraint for that position.
type ResolvedPlans = {
  floors:         Partial<Record<Position, number>>;
  ceilings:       Partial<Record<Position, number>>;
  earliestRound:  Partial<Record<Position, number>>;
  firstByRound:   Partial<Record<Position, number>>;
};
function resolvePlans(constraints: ManualConstraints): ResolvedPlans {
  const floors:        Partial<Record<Position, number>> = { ...(constraints.positionFloors   ?? {}) };
  const ceilings:      Partial<Record<Position, number>> = { ...(constraints.positionCeilings ?? {}) };
  const earliestRound: Partial<Record<Position, number>> = {};
  const firstByRound:  Partial<Record<Position, number>> = {};

  const planByPos: Partial<Record<Position, string | undefined>> = {
    QB: constraints.qbPlan,
    RB: constraints.rbPlan,
    WR: constraints.wrPlan,
    TE: constraints.tePlan,
  };
  for (const pos of POSITIONS) {
    const plan = planByPos[pos];
    if (!plan || plan === "open") continue;
    const rule = PLAN_RULES[pos]?.[plan];
    if (!rule) continue;
    if (rule.floor   !== undefined) floors[pos]   = Math.max(floors[pos]   ?? rule.floor,   rule.floor);
    if (rule.ceiling !== undefined) ceilings[pos] = Math.min(ceilings[pos] ?? rule.ceiling, rule.ceiling);
    if (rule.earliestRound !== undefined) earliestRound[pos] = rule.earliestRound;
    if (rule.firstByRound  !== undefined) firstByRound[pos]  = rule.firstByRound;
  }
  // Legacy round-deadline shortcuts: "Nth QB by round X" / "1st TE by round X"
  // imply an end-of-draft count floor and a soft deadline.
  if (typeof constraints.qb2ByRound === "number") {
    floors.QB = Math.max(floors.QB ?? 2, 2);
  }
  if (typeof constraints.te1ByRound === "number") {
    floors.TE = Math.max(floors.TE ?? 1, 1);
    firstByRound.TE = Math.min(firstByRound.TE ?? constraints.te1ByRound, constraints.te1ByRound);
  }
  return { floors, ceilings, earliestRound, firstByRound };
}

function buildManualPredicate(
  constraints: ManualConstraints | undefined,
): ((c: CompositionResult) => boolean) | null {
  if (!constraints) return null;
  const { floors, ceilings } = resolvePlans(constraints);
  const hasAny =
    Object.keys(floors).length > 0 || Object.keys(ceilings).length > 0;
  if (!hasAny) return null;
  return (c: CompositionResult) => {
    for (const p of POSITIONS) {
      const f  = floors[p];   if (typeof f  === "number" && c[p] < f)  return false;
      const ce = ceilings[p]; if (typeof ce === "number" && c[p] > ce) return false;
    }
    return true;
  };
}

// Validate range constraints against the user's actual picks so far. We can't
// constrain future rounds at the composition level (CompositionResult has no
// per-pick round info), but we can verify the picks taken so far don't already
// violate the rule and surface a warning if they do.
function validateRangeConstraints(
  constraints: ManualConstraints | undefined,
  picks: PickForFilter[],
  currentRound: number,
): string | null {
  if (!constraints) return null;
  const messages: string[] = [];
  const ordinal: Record<Position, number[]> = { QB: [], RB: [], WR: [], TE: [] };
  for (const p of picks) {
    const pos = p.position.toUpperCase() as Position;
    if (pos in ordinal) ordinal[pos].push(p.round);
  }
  const checkBy = (pos: Position, nth: number, byRound: number | undefined, label: string) => {
    if (typeof byRound !== "number") return;
    const r = ordinal[pos][nth - 1];
    if (r === undefined) {
      if (currentRound > byRound) {
        messages.push(`${label} (round ${byRound}) has passed without drafting your ${pos}${nth}.`);
      }
    } else if (r > byRound) {
      messages.push(`${label}: your ${pos}${nth} was taken in round ${r}.`);
    }
  };
  checkBy("QB", 2, constraints.qb2ByRound, "2nd QB by round");
  checkBy("TE", 1, constraints.te1ByRound, "TE1 by round");

  // Plan-derived deadlines + earliestRound violations from picks already taken.
  const { firstByRound, earliestRound } = resolvePlans(constraints);
  const planByPos: Partial<Record<Position, string | undefined>> = {
    QB: constraints.qbPlan, RB: constraints.rbPlan,
    WR: constraints.wrPlan, TE: constraints.tePlan,
  };
  const planLabel = (pos: Position): string => {
    const p = planByPos[pos];
    return (p && PLAN_RULES[pos]?.[p]?.label) || `${pos} plan`;
  };
  for (const pos of POSITIONS) {
    const fb = firstByRound[pos];
    if (typeof fb === "number" && pos !== "QB" /*qb2 handled above*/) {
      const r = ordinal[pos][0];
      if (r === undefined) {
        if (currentRound > fb) messages.push(`${planLabel(pos)}: deadline (round ${fb}) passed without drafting a ${pos}.`);
      } else if (r > fb) {
        messages.push(`${planLabel(pos)}: your first ${pos} was taken in round ${r} (deadline ${fb}).`);
      }
    }
    const er = earliestRound[pos];
    if (typeof er === "number") {
      const tooEarly = ordinal[pos].filter(r => r < er);
      if (tooEarly.length > 0) {
        messages.push(`${planLabel(pos)}: ${pos} drafted in round ${tooEarly[0]} (not allowed before round ${er}).`);
      }
    }
  }
  return messages.length > 0 ? messages.join(" ") : null;
}

// Build a short human-readable reason string for a per-position option.
function buildOptionReason(args: {
  pos: Position;
  isBest: boolean;
  isTowardTarget: boolean;
  targetBuild: string | null;
  sampleTooSmall: boolean;
  qbPlan: QBPlan | undefined;
  rbPlan: RBPlan | undefined;
  wrPlan: WRPlan | undefined;
  tePlan: TEPlan | undefined;
  hypotheticalCounts: Record<Position, number>;
}): string {
  const { pos, isBest, isTowardTarget, targetBuild, sampleTooSmall, qbPlan, rbPlan, wrPlan, tePlan, hypotheticalCounts } = args;
  if (sampleTooSmall) return "Small sample — pick by target build, not per-position rate.";
  if (pos === "QB") {
    if (qbPlan === "2QB"   && hypotheticalCounts.QB <= 2) return "Following your 2-QB plan.";
    if (qbPlan === "1QB")  return "Skips your 1-QB plan — only take if you're changing strategy.";
    if (qbPlan === "early" && hypotheticalCounts.QB === 1) return "Anchors your early-QB plan.";
    if (qbPlan === "late")  return "Late-QB plan — only take if value is strong.";
  }
  if (pos === "RB") {
    if (rbPlan === "zero" && hypotheticalCounts.RB <= 2) return "Selective under your zero-RB plan.";
    if (rbPlan === "hero" && hypotheticalCounts.RB === 1) return "Locks in your hero-RB anchor.";
    if (rbPlan === "anchor" && hypotheticalCounts.RB <= 2) return "Building the anchor-RB foundation.";
  }
  if (pos === "WR") {
    if (wrPlan === "heavy"  && hypotheticalCounts.WR <= 8) return "Stacking WRs for your WR-heavy plan.";
    if (wrPlan === "robust" && hypotheticalCounts.WR <= 5) return "Front-loading WRs for your robust-WR plan.";
  }
  if (pos === "TE") {
    if (tePlan === "elite" && hypotheticalCounts.TE === 1) return "Locks in your elite-TE anchor.";
    if (tePlan === "late")  return "Late-TE plan — only take if value is strong.";
  }
  if (isTowardTarget && targetBuild) return `Best move toward your ${targetBuild} target.`;
  if (isBest)                          return "Highest expected playoff odds among available positions.";
  return "Reasonable alternative — slightly behind the best option.";
}

// ─── Personalized advance rate ────────────────────────────────────────────────
// Always returns the most specific non-zero result — never falls back to the full
// population baseline as long as any matching teams exist.  The tool's purpose is
// to reflect the user's actual draft vs the historical average, so even a sample
// of 1 is more meaningful than showing the generic 16.7% for all drafts.
//
// Cascade: exact picks → smart conditions → first-only → leading N picks → baseline
// Each level uses count > 0 (not a floor) as the only threshold.

function getPersonalizedConditions(
  picks: PickForFilter[],
  seasons?: string[],
): { conditions: FilterCondition[]; rate: number; count: number } {
  if (picks.length === 0) {
    const r = applyFilters([], seasons);
    return { conditions: [], rate: r.advanceRate, count: r.count };
  }

  // 1. Exact — all picks with their specific rounds
  const exactConds = picksToConditions(picks);
  const exactResult = applyFilters(exactConds, seasons);
  if (exactResult.count > 0) {
    return { conditions: exactConds, rate: exactResult.advanceRate, count: exactResult.count };
  }

  // 2. Smart — first picks + early rounds exact + mid rounds lte
  const smartConds = buildSmartConditions(picks);
  if (smartConds.length > 0) {
    const r = applyFilters(smartConds, seasons);
    if (r.count > 0) return { conditions: smartConds, rate: r.advanceRate, count: r.count };
  }

  // 3. First-only — first pick of each position only
  const firstOnlyConds = buildFirstOnlyConditions(picks);
  if (firstOnlyConds.length > 0) {
    const r = applyFilters(firstOnlyConds, seasons);
    if (r.count > 0) return { conditions: firstOnlyConds, rate: r.advanceRate, count: r.count };
  }

  // 4. Leading N picks — cascade from 5 picks down to 1
  const maxLeading = Math.min(5, picks.length - 1);
  for (let n = maxLeading; n >= 1; n--) {
    const leadingConds = picksToConditions(picks.slice(0, n));
    if (leadingConds.length === 0) continue;
    const r = applyFilters(leadingConds, seasons);
    if (r.count > 0) return { conditions: leadingConds, rate: r.advanceRate, count: r.count };
  }

  // 5. Only reach here if zero teams match any level — show full population
  const full = applyFilters([], seasons);
  return { conditions: [], rate: full.advanceRate, count: full.count };
}

// ─── Main export ─────────────────────────────────────────────────────────────

export function computeLiveAdvisor(
  picks: PickForFilter[],
  currentRound: number,
  totalRounds: number,
  seasons?: string[],
  opts?: AdvisorOptions,
): LiveAdvisorResponse {
  const phase: "round-specific" | "composition-guide" =
    currentRound <= ROUND_SPECIFIC_MAX ? "round-specific" : "composition-guide";

  const counts = countsByPosition(picks);
  const mode = opts?.mode ?? "auto";
  const manualPredicate = mode === "manual"
    ? buildManualPredicate(opts?.manualConstraints)
    : null;
  // Hard-filter invariants: even when the manual pool falls back to unconstrained
  // historical data (manualFallbackActive), per-option picks must never directly
  // violate a ceiling (e.g. 1QB plan after one QB drafted ⇒ QB option excluded),
  // and must never violate a plan's earliestRound (e.g. Late QB ⇒ no QB in R1-8).
  const resolvedPlans = mode === "manual" && opts?.manualConstraints
    ? resolvePlans(opts.manualConstraints)
    : null;
  const manualCeilings:      Partial<Record<Position, number>> = resolvedPlans?.ceilings      ?? {};
  const manualEarliestRound: Partial<Record<Position, number>> = resolvedPlans?.earliestRound ?? {};
  let manualWarning: string | null = mode === "manual"
    ? validateRangeConstraints(opts?.manualConstraints, picks, currentRound)
    : null;

  // ── 1. Reliable base conditions ──
  const {
    conditions: reliableConds,
    smartConditions: smartConds,
    firstOnlyConditions: firstOnlyConds,
    count: reliableCount,
    advanceRate: reliableRate,
    filterMode,
  } = getReliableConditions(picks, seasons);

  // ── 2. Personalized conditions ──
  const isGenericFiltering = filterMode === "unconstrained" && picks.length >= GENERIC_FILTER_MIN_PICKS;
  const {
    conditions: personalizedConds,
    rate:       personalizedRate,
    count:      personalizedCount,
  } = getPersonalizedConditions(picks, seasons);

  const compBaseConds = personalizedConds.length > 0 ? personalizedConds : reliableConds;
  const compResultRaw = applyFiltersWithCompositions(compBaseConds, seasons);

  const personalizedFallbackConds =
    firstOnlyConds.length > 0 ? firstOnlyConds
    : smartConds.length > 0   ? smartConds
    : reliableConds.length > 0 ? reliableConds
    : null;
  const fallbackCompsRaw = personalizedFallbackConds
    ? applyFiltersWithCompositions(personalizedFallbackConds, seasons).topCompositions
    : [];

  // Apply manual constraints (post-filter predicate on compositions). If the
  // user's rules empty the pool, fall back to the unconstrained set and warn.
  let topCompsForBuild = compResultRaw.topCompositions;
  let fallbackComps    = fallbackCompsRaw;
  let manualFallbackActive = false;
  if (manualPredicate) {
    const filteredTop = compResultRaw.topCompositions.filter(manualPredicate);
    const filteredFb  = fallbackCompsRaw.filter(manualPredicate);
    const reachable = (c: CompositionResult) =>
      c.QB >= counts.QB && c.RB >= counts.RB &&
      c.WR >= counts.WR && c.TE >= counts.TE &&
      (c.QB + c.RB + c.WR + c.TE) === totalRounds;
    const anyReachable =
      filteredTop.some(reachable) || filteredFb.some(reachable);
    if (anyReachable) {
      topCompsForBuild = filteredTop;
      fallbackComps    = filteredFb;
    } else {
      manualWarning = "Your manual constraints don't match any historical builds at this point — showing unconstrained recommendations.";
      manualFallbackActive = true;
    }
  }
  // When fallback is active, predicate must NOT be applied anywhere else.
  const effectivePredicate = manualFallbackActive ? null : manualPredicate;

  // ── Committed target build ──
  // If client passed a targetBuild and it's still reachable, defend it.
  // Otherwise pick the highest-E[AR] build and flag retargeted.
  const reachableForCounts = (c: CompositionResult) =>
    c.QB >= counts.QB && c.RB >= counts.RB &&
    c.WR >= counts.WR && c.TE >= counts.TE &&
    (c.QB + c.RB + c.WR + c.TE) === totalRounds;

  const allReachable = [...topCompsForBuild, ...fallbackComps].filter(reachableForCounts);
  const targetWanted = opts?.targetBuild;
  // Viability threshold: if the defended target's AR drops well below baseline,
  // it's no longer worth defending — force a retarget. We use BASELINE − 2pp so
  // targets that sit near baseline (most strong builds do) remain defended while
  // truly poor targets get pruned.
  const VIABILITY_THRESHOLD = BASELINE - 2; // 14.67%
  let committedTargetComp: CompositionResult | undefined;
  let retargeted = false;
  if (targetWanted) {
    const found = allReachable.find(c => c.build === targetWanted);
    if (found && found.advanceRate >= VIABILITY_THRESHOLD) {
      committedTargetComp = found;
    } else {
      retargeted = true;
    }
  }
  if (!committedTargetComp) {
    // Highest historical advance rate among builds with sufficient sample
    // (MIN_BUILD_TEAMS). The sample-size filter is our confidence guard;
    // beyond it, raw AR is the unbiased expected playoff probability for
    // teams that reached that build.
    committedTargetComp = [...allReachable]
      .filter(c => c.teams >= MIN_BUILD_TEAMS)
      .sort((a, b) => b.advanceRate - a.advanceRate)[0]
      ?? [...allReachable].sort((a, b) => b.advanceRate - a.advanceRate)[0];
  }
  const committedTarget = committedTargetComp?.build ?? null;
  // When the user explicitly locked a target build, honor its per-position
  // counts as ceilings in the per-option loop below. Without this, a
  // hypothetical pick that exceeds the locked build's count for a position
  // (e.g. a 3rd TE under a locked 2-6-8-2) silently falls back to a different
  // reachable build and can still win the recommendation sort — contradicting
  // the lock the UI is defending.
  const userLockedTarget = !!targetWanted && !!committedTargetComp;
  const lockedCounts: Record<Position, number> | null = userLockedTarget
    ? {
        QB: committedTargetComp.QB,
        RB: committedTargetComp.RB,
        WR: committedTargetComp.WR,
        TE: committedTargetComp.TE,
      }
    : null;

  const recommendedBuild =
    (committedTargetComp
      ? buildFromComp(committedTargetComp, counts)
      : null) ??
    buildRecommendedBuild(topCompsForBuild, counts, totalRounds) ??
    (fallbackComps.length > 0
      ? buildRecommendedBuild(fallbackComps, counts, totalRounds)
      : null);

  // ── 3. Top achievable builds ──
  const topBuilds = buildTopAchievableBuilds(
    topCompsForBuild, fallbackComps, counts, totalRounds, 5,
  );
  const buildMatchingTeams = compResultRaw.count;

  // ── Auto-lock ──
  // When only one viable build remains reachable, there is nothing left to
  // choose between — commit to it automatically instead of waiting for the user
  // to lock it manually later in the draft.
  const autoLocked = topBuilds.length === 1;

  // ── Sample-too-small + lottery ticket ──
  const sampleTooSmall = picks.length > 0 && buildMatchingTeams < MIN_BUILD_TEAMS;
  const lotteryBuild = sampleTooSmall
    ? findLotteryBuild(topCompsForBuild, fallbackComps, counts, totalRounds)
    : null;

  // ── Headline rate ──
  // Fix bug #1 (18.3% at 0 picks): at 0 picks, headline is the population baseline.
  // After picks, use E[AR] over reachable builds — not the max-AR build outlier.
  let headlineRate: number;
  if (picks.length === 0) {
    headlineRate = BASELINE;
  } else {
    const eAR = computeExpectedAR(topCompsForBuild, counts, totalRounds);
    headlineRate = eAR > 0
      ? eAR
      : (computeExpectedAR(fallbackComps, counts, totalRounds) || personalizedRate);
  }

  if (phase === "composition-guide" || isGenericFiltering) {
    return {
      phase,
      filterMode,
      matchingTeams: personalizedCount,
      currentAdvanceRate: headlineRate,
      baseline: BASELINE,
      isGenericFiltering,
      recommendedBuild,
      topBuilds,
      buildMatchingTeams,
      nextPickOptions: [],
      mode,
      committedTarget,
      autoLocked,
      retargeted,
      sampleTooSmall,
      lotteryBuild,
      manualWarning,
      lockedExclusions: [],
    };
  }

  // ── 5. Round-specific: test each position as next pick ──
  // displayRate is now E[AR] across reachable builds (not max-AR outlier) — this
  // is the core fix for the "WR-TE-QB-WR recommends QB/TE on thin sample" bug.
  // topBuild label still shows the committed target if reachable post-pick;
  // otherwise the highest-E[AR] reachable build.
  const rawOptions: NextPickOption[] = [];
  const lockedExclusions: LockedExclusion[] = [];
  const optionHypotheticalCounts = new Map<Position, Record<Position, number>>();

  for (const pos of POSITIONS) {
    const hyp = hypotheticalCondition(picks, pos, currentRound);
    const { rate: optRate, count: optCount } = getOptionRate(
      pos, picks, currentRound, totalRounds, seasons,
    );

    const hypotheticalCounts = countsByPosition([...picks, { position: pos, round: currentRound }]);
    // Hard-filter: if taking this position would breach a manual ceiling, exclude.
    const ceil = manualCeilings[pos];
    if (typeof ceil === "number" && hypotheticalCounts[pos] > ceil) continue;
    // Hard-filter: if the user has explicitly locked a target build, never
    // recommend a position whose hypothetical count would exceed the locked
    // build's count for that position. Surface the exclusion so the UI can
    // explain why the position is missing from recommendations.
    if (lockedCounts && hypotheticalCounts[pos] > lockedCounts[pos]) {
      const lockedCount = lockedCounts[pos];
      const currentCount = counts[pos];
      const noun = lockedCount === 1 ? `${pos}` : `${pos}s`;
      lockedExclusions.push({
        position: pos,
        lockedBuild: committedTarget ?? "",
        lockedCount,
        currentCount,
        reason:
          `Capped by your locked ${committedTarget ?? "build"} ` +
          `(already have ${currentCount} ${noun}). Unlock to consider.`,
      });
      continue;
    }
    // Hard-filter: if a plan forbids this position before round R (e.g. Late QB,
    // Zero RB, Punt TE), exclude the option in those rounds.
    const earliest = manualEarliestRound[pos];
    if (typeof earliest === "number" && currentRound < earliest) continue;
    // NOTE: auto mode never hard-excludes a position. Every position the drafter
    // could realistically take stays visible — even at a poor (honest) AR — so the
    // option list never hides a legitimate choice. Off-meta picks (e.g. a 2nd QB
    // or 2nd TE) are kept honest by the consistent-headline scoring below, which
    // scores them over the same broadened cohort the post-pick headline uses
    // rather than a survivor-biased early-stacking pool.
    let optTopBuild   = "—";
    let optTopBuildAR = 0;
    let compositionNeeded: Record<Position, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
    let optExpectedAR = 0;

    const computeFromComps = (comps: CompositionResult[]) => {
      const filtered = effectivePredicate ? comps.filter(effectivePredicate) : comps;
      // Prefer committed target if reachable after this hypothetical pick
      const targetReachable = committedTarget
        ? filtered.find(c =>
            c.build === committedTarget &&
            c.QB >= hypotheticalCounts.QB && c.RB >= hypotheticalCounts.RB &&
            c.WR >= hypotheticalCounts.WR && c.TE >= hypotheticalCounts.TE &&
            (c.QB + c.RB + c.WR + c.TE) === totalRounds)
        : undefined;
      const built = targetReachable
        ? buildFromComp(targetReachable, hypotheticalCounts)
        : buildRecommendedBuild(filtered, hypotheticalCounts, totalRounds);
      const eAR = computeExpectedAR(filtered, hypotheticalCounts, totalRounds);
      return { built, eAR };
    };

    if (optCount >= OPT_FLOOR) {
      const testConds = hyp ? [...reliableConds, hyp] : reliableConds;
      const optCompResult = applyFiltersWithCompositions(testConds, seasons);
      const { built, eAR } = computeFromComps(optCompResult.topCompositions);
      if (built) {
        optTopBuild       = built.build;
        optTopBuildAR     = built.advanceRate;
        compositionNeeded = built.remaining;
      } else if (effectivePredicate) {
        // Manual mode hard-filter: this position has zero reachable constrained
        // builds. Exclude entirely — do not fall back to the unconstrained
        // recommendedBuild AR, which would violate the user's rules.
        continue;
      } else if (recommendedBuild) {
        optTopBuild       = recommendedBuild.build;
        optTopBuildAR     = recommendedBuild.advanceRate;
        compositionNeeded = {
          QB: Math.max(0, recommendedBuild.targetCounts.QB - hypotheticalCounts.QB),
          RB: Math.max(0, recommendedBuild.targetCounts.RB - hypotheticalCounts.RB),
          WR: Math.max(0, recommendedBuild.targetCounts.WR - hypotheticalCounts.WR),
          TE: Math.max(0, recommendedBuild.targetCounts.TE - hypotheticalCounts.TE),
        };
      }
      optExpectedAR = eAR;
    } else if (effectivePredicate) {
      // Manual mode with thin sample: same hard-filter invariant — only emit
      // this option if it's compatible with the constraints.
      const { built, eAR } = computeFromComps(topCompsForBuild);
      if (!built) continue;
      optTopBuild       = built.build;
      optTopBuildAR     = built.advanceRate;
      compositionNeeded = built.remaining;
      optExpectedAR = eAR;
    } else if (recommendedBuild) {
      optTopBuild       = recommendedBuild.build;
      optTopBuildAR     = recommendedBuild.advanceRate;
      compositionNeeded = {
        QB: Math.max(0, recommendedBuild.targetCounts.QB - hypotheticalCounts.QB),
        RB: Math.max(0, recommendedBuild.targetCounts.RB - hypotheticalCounts.RB),
        WR: Math.max(0, recommendedBuild.targetCounts.WR - hypotheticalCounts.WR),
        TE: Math.max(0, recommendedBuild.targetCounts.TE - hypotheticalCounts.TE),
      };
    }

    // displayRate. Whenever no *manual* constraint is active, the option AR is
    // computed exactly like the post-pick headline (consistent-headline scoring),
    // so the card matches the rate shown after the pick is committed — authoritatively,
    // with no legacy fallback that could reintroduce the option↔headline discontinuity.
    // This now also covers locked-target mode (auto + targetBuild): locking a build
    // must NOT re-rank the options. Locking the very build auto already recommended
    // used to flip "Best" (e.g. WR→TE) because the locked path scored over the
    // survivor-biased `reliableConds + hyp` cohort (computeExpectedAR) instead of the
    // consistent headline. The lock still does its job via the hard cap above
    // (positions exceeding the locked build's counts are excluded) and via the
    // committed-target topBuild label — but the surviving options keep their honest,
    // lock-invariant AR. Only constrained manual mode keeps the constrained scoring:
    // E[AR] over reachable builds > target-build AR > raw optRate.
    const displayRate = !effectivePredicate
      ? computeConsistentHeadlineAR(
          [...picks, { position: pos, round: currentRound }],
          hypotheticalCounts, totalRounds, seasons,
        )
      : (optExpectedAR > 0 ? optExpectedAR : (optTopBuildAR > 0 ? optTopBuildAR : optRate));

    rawOptions.push({
      position: pos,
      advanceRate: parseFloat(displayRate.toFixed(2)),
      delta: parseFloat((displayRate - BASELINE).toFixed(2)),
      label: "Best",
      sampleSize: optCount,
      // When the build cohort is too thin to trust per-position rates (the UI
      // already tells the user to pick by build, not by rate), every option's
      // rate rests on a thin history — flag it low regardless of the raw
      // optCount, which in this regime can be a population-fallback artifact.
      confidence: sampleTooSmall ? "low" : sampleConfidence(optCount),
      topBuild: optTopBuild,
      topBuildAdvanceRate: optTopBuildAR,
      compositionNeeded,
      reason: "",
    });
    optionHypotheticalCounts.set(pos, hypotheticalCounts);
  }

  // Assign labels: "Best" goes to the highest AR among options with sufficient sample volume.
  // Options with < BEST_LABEL_MIN_SAMPLE_RATIO of the max-sample option are excluded from
  // "Best" consideration — prevents low-volume exotic picks (e.g. elite TE falling to R2)
  // from outranking high-volume mainstream options on a small self-selected sample.
  const maxSample = Math.max(...rawOptions.map(o => o.sampleSize));
  const qualifiedForBest = new Set(
    rawOptions
      .filter(o => o.sampleSize >= maxSample * BEST_LABEL_MIN_SAMPLE_RATIO)
      .map(o => o.position),
  );
  const bestPool = qualifiedForBest.size > 0
    ? rawOptions.filter(o => qualifiedForBest.has(o.position))
    : rawOptions;
  const maxRate = Math.max(...bestPool.map(o => o.advanceRate));
  for (const opt of rawOptions) {
    // Disqualified options (too-small sample vs the field) are capped at "Above Average"
    if (!qualifiedForBest.has(opt.position) && qualifiedForBest.size > 0) {
      const d = opt.advanceRate - BASELINE;
      opt.label = d >= 0.5 ? "Above Average" : d >= -0.5 ? "Average" : "Below Average";
    } else {
      opt.label = assignLabel(opt.advanceRate, maxRate);
    }
    // When the cohort is too thin to trust per-position rates, suppress "Best"
    // so the UI surfaces top builds + lottery ticket instead.
    if (sampleTooSmall && opt.label === "Best") {
      opt.label = "Above Average";
    }
  }

  // Populate per-option reason strings now that labels are finalized.
  const constraintsForReason = mode === "manual" ? opts?.manualConstraints : undefined;
  for (const opt of rawOptions) {
    const hypotheticalCounts = optionHypotheticalCounts.get(opt.position) ?? counts;
    opt.reason = buildOptionReason({
      pos: opt.position,
      isBest: opt.label === "Best",
      isTowardTarget: !!committedTarget && opt.topBuild === committedTarget,
      targetBuild: committedTarget,
      sampleTooSmall,
      qbPlan: constraintsForReason?.qbPlan,
      rbPlan: constraintsForReason?.rbPlan,
      wrPlan: constraintsForReason?.wrPlan,
      tePlan: constraintsForReason?.tePlan,
      hypotheticalCounts,
    });
  }

  rawOptions.sort((a, b) => b.advanceRate - a.advanceRate);

  return {
    phase,
    filterMode,
    matchingTeams: personalizedCount,
    currentAdvanceRate: headlineRate,
    baseline: BASELINE,
    isGenericFiltering,
    recommendedBuild,
    topBuilds,
    buildMatchingTeams,
    nextPickOptions: rawOptions,
    mode,
    committedTarget,
    autoLocked,
    retargeted,
    sampleTooSmall,
    lotteryBuild,
    manualWarning,
    lockedExclusions,
  };
}
