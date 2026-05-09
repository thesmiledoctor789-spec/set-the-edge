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
import { getCompositions, getRecommendation } from "./bbmLookup.js";

// Minimal type for composition-lookup recommendation (from bbmLookup)
type LookupRec = { position: string; projected_advance_rate: number; delta_vs_baseline?: number };

// ─── Constants ───────────────────────────────────────────────────────────────

const BASELINE                = 16.67;
const POPULATION_FLOOR        = 5_000;   // minimum teams for base AR
const OPT_FLOOR               = 1_000;   // minimum teams for per-option AR
const ROUND_SPECIFIC_MAX      = 12;
const GENERIC_FILTER_MIN_PICKS = 8;      // don't enter generic mode before this many picks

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

export interface NextPickOption {
  position: Position;
  advanceRate: number;
  delta: number;           // vs 16.67% baseline
  label: PickLabel;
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
  isOnTrack: boolean;
}

export interface LiveAdvisorResponse {
  phase: "round-specific" | "composition-guide";
  filterMode: FilterMode;
  matchingTeams: number;
  currentAdvanceRate: number;
  baseline: number;
  isGenericFiltering: boolean;
  /** True when ≥0.5% spread exists between position options — Next Pick tab is actionable */
  nextPickMeaningful: boolean;
  recommendedBuild: RecommendedBuild | null;
  topBuilds: RecommendedBuild[];
  buildMatchingTeams: number;
  nextPickOptions: NextPickOption[];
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
    conditions: hypConds,
    firstOnlyConditions: hypFirstOnly,
    smartConditions: hypSmart,
    count: hypCount,
    filterMode: hypMode,
  } = getReliableConditions(newPicks, seasons);

  const hypotheticalCounts = countsByPosition(newPicks);
  const isGeneric = hypMode === "unconstrained" && newPicks.length > 0;

  // Build the composition pool exactly the way computeLiveAdvisor builds allCompositions
  // for the round-N+1 state (after this pick).  By doing so, the AR returned here is
  // identical to the displayAdvanceRate the user would see in the next round — ensuring
  // the option card prediction and the post-pick header are always consistent.
  //
  // Generic (unconstrained) → use firstOnly conditions (mirrors isGenericFiltering branch)
  // Non-generic             → use the reliable conditions directly (mirrors non-generic)
  const buildConds = isGeneric
    ? (hypFirstOnly.length > 0 ? hypFirstOnly : hypSmart.length > 0 ? hypSmart : hypConds)
    : hypConds;

  const compResult    = applyFiltersWithCompositions(buildConds, seasons);
  const hypFallback   = getGlobalFallbackCompositions(hypotheticalCounts, totalRounds);

  // Merge: compResult first (filtered-population signal), fallback fills gaps.
  // Same dedup order that computeLiveAdvisor uses for allCompositions.
  const hypSeen = new Set<string>();
  const hypComps: CompositionResult[] = [];
  for (const c of [...compResult.topCompositions, ...hypFallback]) {
    const key = `${c.QB}-${c.RB}-${c.WR}-${c.TE}`;
    if (!hypSeen.has(key)) { hypSeen.add(key); hypComps.push(c); }
  }

  const build = buildRecommendedBuild(hypComps, hypotheticalCounts, totalRounds);
  return { rate: build?.advanceRate ?? BASELINE, count: hypCount };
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

  // ── 1. Reliable base conditions ──────────────────────────────────────────────
  const {
    conditions: reliableConds,
    smartConditions: smartConds,
    firstOnlyConditions: firstOnlyConds,
    count: reliableCount,
    advanceRate: reliableRate,
    filterMode,
  } = getReliableConditions(picks, seasons);

  const isGenericFiltering = filterMode === "unconstrained" && picks.length >= GENERIC_FILTER_MIN_PICKS;
  const buildConds = isGenericFiltering
    ? (firstOnlyConds.length > 0 ? firstOnlyConds : smartConds.length > 0 ? smartConds : reliableConds)
    : reliableConds;

  // ── 2. Base composition result ────────────────────────────────────────────────
  const compResult  = applyFiltersWithCompositions(buildConds, seasons);
  const globalFallback = getGlobalFallbackCompositions(counts, totalRounds);

  // ── 3. Unified composition pool (Bug 2 fix) ───────────────────────────────────
  // Gather compositions from the base filter AND each position's hypothetical filter
  // so the Build Target tab and position cards always show consistent builds.
  const seenComps = new Set<string>();
  const allCompositions: CompositionResult[] = [];
  const addComp = (c: CompositionResult) => {
    const key = `${c.QB}-${c.RB}-${c.WR}-${c.TE}`;
    if (!seenComps.has(key)) { seenComps.add(key); allCompositions.push(c); }
  };
  for (const c of [...compResult.topCompositions, ...globalFallback]) addComp(c);

  // When in round-specific (non-generic) mode, enrich the pool with each position's
  // hypothetical filter result — this is what feeds optTopBuild on each card.
  if (phase === "round-specific" && !isGenericFiltering) {
    for (const pos of POSITIONS) {
      const hyp = hypotheticalCondition(picks, pos, currentRound);
      if (!hyp) continue;
      const optCompResult = applyFiltersWithCompositions([...reliableConds, hyp], seasons);
      for (const c of optCompResult.topCompositions) addComp(c);
    }
  }
  allCompositions.sort((a, b) => b.advanceRate - a.advanceRate);

  // ── 4. Recommended build + top builds (from unified pool) ─────────────────────
  const recommendedBuild =
    buildRecommendedBuild(allCompositions, counts, totalRounds) ??
    (isGenericFiltering
      ? buildRecommendedBuild(globalFallback, counts, totalRounds)
      : null);

  const topBuilds = buildTopAchievableBuilds(allCompositions, [], counts, totalRounds, 5);
  const buildMatchingTeams = compResult.count;

  // displayAdvanceRate must always be ≤ the best build AR shown in the Build Target tab.
  // Using reliableRate (the raw filter-population AR) can exceed topBuilds[0].advanceRate
  // because rare compositions (< 200 teams) are excluded from topBuilds but still
  // contribute to the population advance rate — creating an illogical display.
  // Solution: always use the recommended build's AR (same source as topBuilds) for display.
  // Falls back to reliableRate only when no achievable build exists at all.
  const displayAdvanceRate = recommendedBuild?.advanceRate ?? reliableRate;

  // ── 5. Composition-guide phase (rounds 13+) ───────────────────────────────────
  if (phase === "composition-guide") {
    return {
      phase, filterMode,
      matchingTeams: reliableCount, currentAdvanceRate: displayAdvanceRate,
      baseline: BASELINE, isGenericFiltering, nextPickMeaningful: false,
      recommendedBuild, topBuilds, buildMatchingTeams, nextPickOptions: [],
    };
  }

  // ── 6. Round-specific: compute per-position options ───────────────────────────

  // Bug 1 fix: when the filter is unconstrained (generic), the filter engine can't
  // differentiate positions — it returns the same AR for all four.
  // Fall back to the composition-lookup projected rates which ARE position-specific.
  const lookupRecs: LookupRec[] = isGenericFiltering
    ? ((getRecommendation(counts as any, currentRound) as any)?.recommendations ?? [])
    : [];

  const rawOptions: NextPickOption[] = [];

  for (const pos of POSITIONS) {
    // ── Advance rate ──────────────────────────────────────────────────────────
    let optRate: number;
    let optCount: number;

    if (isGenericFiltering) {
      // Use composition-lookup projected AR so positions show differentiated rates
      const rec = lookupRecs.find(r => r.position === pos);
      optRate  = rec?.projected_advance_rate ?? BASELINE;
      optCount = 0;
    } else {
      // Filter engine gives accurate per-position rates when sample is sufficient
      const r = getOptionRate(pos, picks, currentRound, totalRounds, seasons);
      optRate  = r.rate;
      optCount = r.count;
    }

    // ── Best achievable build for this hypothetical pick ─────────────────────
    // Uses the unified pool so it always matches something in the Build Target tab
    const hypotheticalCounts = countsByPosition([...picks, { position: pos, round: currentRound }]);
    const optBuild = buildRecommendedBuild(allCompositions, hypotheticalCounts, totalRounds);

    let optTopBuild   = "—";
    let optTopBuildAR = 0;
    let compositionNeeded: Record<Position, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };

    if (optBuild) {
      optTopBuild   = optBuild.build;
      optTopBuildAR = optBuild.advanceRate;
      compositionNeeded = optBuild.remaining;
    } else if (recommendedBuild) {
      optTopBuild   = recommendedBuild.build;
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
      label: "Best",    // placeholder — assigned below
      sampleSize: optCount,
      topBuild: optTopBuild,
      topBuildAdvanceRate: optTopBuildAR,
      compositionNeeded,
    });
  }

  // ── 7. Label assignment + sort ────────────────────────────────────────────────
  const maxRate = Math.max(...rawOptions.map(o => o.advanceRate));
  for (const opt of rawOptions) opt.label = assignLabel(opt.advanceRate, maxRate);
  rawOptions.sort((a, b) => b.advanceRate - a.advanceRate);

  // ── 8. Determine if Next Pick tab is actionable (Bug 3 fix) ──────────────────
  // "Meaningful" = at least 0.5% spread between best and worst position option.
  // When all positions show the same AR the tab adds no value — signal the UI to
  // switch to Build Target automatically.
  const spread = rawOptions.length >= 2
    ? rawOptions[0].advanceRate - rawOptions[rawOptions.length - 1].advanceRate
    : 0;
  const nextPickMeaningful = spread >= 0.5;

  return {
    phase, filterMode,
    matchingTeams: reliableCount, currentAdvanceRate: displayAdvanceRate,
    baseline: BASELINE, isGenericFiltering, nextPickMeaningful,
    recommendedBuild, topBuilds, buildMatchingTeams, nextPickOptions: rawOptions,
  };
}
