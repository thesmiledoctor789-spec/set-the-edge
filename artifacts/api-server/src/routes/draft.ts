import { Router, type IRouter } from "express";
import { readFileSync, statSync } from "fs";
import { createHash } from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import {
  CalculateAdvanceRatesBody,
  GetPositionOptionsBody,
  GetDraftPreviewBody,
} from "@workspace/api-zod";
import {
  getRecommendation,
  getRoundSignals,
  getKeyInsights,
  getCompositions,
  getMeta,
  getAllRoundRates,
  getPositionRoundRate,
  TRUE_BASELINES,
  type PositionCounts,
  type PositionRecommendation,
  type RecommendationLabel,
} from "../lib/bbmLookup.js";
import {
  loadAndMergeSeasons,
  preloadAllSeasons,
  ALL_SEASON_KEYS,
} from "../lib/seasonLoader.js";
import {
  initFilterEngine,
  applyFilters,
  applyFiltersWithCompositions,
  picksToConditions,
  hypotheticalCondition,
  getLoadedSeasonKeys,
  type PickForFilter,
} from "../lib/filterEngine.js";
import { getAuth } from "@clerk/express";
import { getUserAdpSnapshot } from "./userAdp.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ADP list — loaded at startup and hot-reloaded when the underlying file's
// mtime changes (the daily update-adp.mjs script rewrites it in place).
type AdpPlayer = { rank: number; name: string; position: string; team: string | null; adp: number };
let adpList: AdpPlayer[] = [];
let adpPath: string | null = null;
let adpMtimeMs = 0;
const ADP_CANDIDATES = [
  path.join(__dirname, "adp2025.json"),
  path.join(__dirname, "../../src/data/adp2025.json"),
  path.join(__dirname, "../src/data/adp2025.json"),
];

function loadAdpFromDisk(): void {
  for (const p of ADP_CANDIDATES) {
    try {
      const parsed = JSON.parse(readFileSync(p, "utf-8"));
      if (Array.isArray(parsed) && parsed.length > 0) {
        adpList = parsed;
        adpPath = p;
        adpMtimeMs = statSync(p).mtimeMs;
        return;
      }
    } catch { /* try next */ }
  }
}

/**
 * Cheaply check whether the ADP file on disk has changed since we last read
 * it, and reload if so. Called by /adp and /adp/meta. Falls back silently on
 * stat failure — we never want a stat hiccup to kill a request.
 */
function refreshAdpIfChanged(): void {
  if (!adpPath) { loadAdpFromDisk(); return; }
  try {
    const mtime = statSync(adpPath).mtimeMs;
    if (mtime !== adpMtimeMs) {
      loadAdpFromDisk();
      refreshAdpSourceLabel();
    }
  } catch { /* keep cached */ }
}

loadAdpFromDisk();

// Player list — loaded once at startup (from Sleeper API snapshot, used internally)
let playerList: Array<{ name: string; position: string; team: string | null }> = [];
(() => {
  const candidates = [
    path.join(__dirname, "players2025.json"),               // prod: dist/
    path.join(__dirname, "../../src/data/players2025.json"), // dev: src/routes/ → src/data/
    path.join(__dirname, "../src/data/players2025.json"),    // dist/ → api-server/src/data/
  ];
  for (const p of candidates) {
    try { playerList = JSON.parse(readFileSync(p, "utf-8")); return; } catch { /* try next */ }
  }
})();

// Pre-load season files at startup
preloadAllSeasons();
initFilterEngine();

// ─── Response Cache ────────────────────────────────────────────────────────────
// Caches identical API requests (same picks/rounds/seasons) for 60 seconds.
// Safe because all filter/advisor data is read-only at runtime.
const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 500;
type CacheEntry = { data: unknown; expiry: number };
const responseCache = new Map<string, CacheEntry>();

function cacheKeyFor(body: unknown): string {
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

function getCached(key: string): unknown | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiry) { responseCache.delete(key); return null; }
  return entry.data;
}

function setCached(key: string, data: unknown): void {
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = responseCache.keys().next().value;
    if (firstKey !== undefined) responseCache.delete(firstKey);
  }
  responseCache.set(key, { data, expiry: Date.now() + CACHE_TTL_MS });
}

// ─── Concurrency Limiter ───────────────────────────────────────────────────────
// Caps simultaneous in-flight heavy computations to protect the server under load.
const MAX_CONCURRENT = 20;
let activeConcurrent = 0;

function checkConcurrency(res: import("express").Response): boolean {
  if (activeConcurrent >= MAX_CONCURRENT) {
    res.status(429).json({ error: "Server is busy — please try again in a moment." });
    return false;
  }
  return true;
}

const router: IRouter = Router();

type Position = "QB" | "RB" | "WR" | "TE";

// Hard caps: never recommend past these counts
const POSITION_HARD_CAPS: Record<Position, number> = { QB: 3, RB: 8, WR: 10, TE: 3 };
// Soft caps: downgrade label when already well-stocked
const POSITION_SOFT_CAPS: Record<Position, number> = { QB: 2, RB: 6, WR: 8, TE: 2 };

function buildComboFromPicks(picks: Array<{ position: string }>): PositionCounts {
  const combo: PositionCounts = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const pick of picks) {
    const pos = pick.position as keyof PositionCounts;
    if (pos in combo) combo[pos]++;
  }
  return combo;
}

function labelToUiCase(label: RecommendationLabel): string {
  const map: Record<RecommendationLabel, string> = {
    BEST: "Best",
    NEUTRAL: "Neutral",
    CAUTION: "Caution",
    AVOID: "Avoid",
  };
  return map[label] ?? label;
}

/**
 * Derive a label from a delta vs baseline using consistent thresholds.
 * The lookup table uses "winner takes all" labeling (only the top position is BEST,
 * everything else is AVOID). This function re-derives labels correctly from the delta.
 */
function labelFromDelta(delta: number): RecommendationLabel {
  if (delta >= 2.0) return "BEST";
  if (delta >= 0.3) return "NEUTRAL";
  if (delta >= -1.5) return "CAUTION";
  return "AVOID";
}

/**
 * Post-process recommendations to:
 * 1. Normalize labels from delta_vs_baseline (fixes winner-takes-all lookup bias)
 * 2. Apply hard/soft roster caps
 * 3. Apply QB timing strategy rules
 */
function postProcessRecommendations(
  recs: PositionRecommendation[],
  combo: PositionCounts,
  round = 1
): PositionRecommendation[] {
  const processed = recs.map(rec => {
    const pos = rec.position as Position;
    const count = combo[pos];

    // Step 1: Re-normalize label from delta (fixes the "all AVOID" problem from lookup data)
    let label: RecommendationLabel = labelFromDelta(rec.delta_vs_baseline ?? 0);

    // Step 2: Hard cap — already at max, always AVOID
    if (count >= POSITION_HARD_CAPS[pos]) {
      return { ...rec, label: "AVOID" as RecommendationLabel };
    }

    // Step 3: Soft cap — only downgrade if the delta doesn't strongly justify the pick.
    if (count >= POSITION_SOFT_CAPS[pos]) {
      const delta = rec.delta_vs_baseline ?? 0;
      if (delta < 1.0) {
        const downgrade: Record<RecommendationLabel, RecommendationLabel> = {
          BEST: "NEUTRAL", NEUTRAL: "CAUTION", CAUTION: "AVOID", AVOID: "AVOID",
        };
        label = downgrade[label];
      }
    }

    // Step 4: Early QB suppression (rounds 1-5, no QB yet)
    if (pos === "QB" && combo.QB === 0 && round < 6) {
      label = round <= 3 ? "AVOID" : "CAUTION";
    }

    // Step 5: Prime QB window (rounds 6-10, 0 QBs) — ensure QB is at least CAUTION
    if (pos === "QB" && combo.QB === 0 && round >= 6 && round <= 10) {
      if (label === "AVOID") label = "CAUTION";
    }

    // Step 6: Urgent QB (round 12+, still no QB) — bump to BEST
    if (pos === "QB" && combo.QB === 0 && round >= 12) {
      label = "BEST";
    }

    // Step 7: Urgent 2nd QB (round 14+, only 1 QB) — need 2 QBs minimum
    if (pos === "QB" && combo.QB === 1 && round >= 14) {
      label = label === "AVOID" ? "CAUTION" : label;
    }

    // Step 8: Late-round TE cap — 2 TEs is plenty in best ball; 3rd TE in rounds 14+ is wasteful
    if (pos === "TE" && combo.TE >= 2 && round >= 14) {
      label = "AVOID";
    }

    return { ...rec, label };
  });

  const labelOrder: Record<RecommendationLabel, number> = { BEST: 0, NEUTRAL: 1, CAUTION: 2, AVOID: 3 };
  const sorted = processed.sort((a, b) => labelOrder[a.label] - labelOrder[b.label]);

  // Final: ensure the clear top pick gets BEST. Without this, WR in round 1
  // shows as NEUTRAL (delta only ~+1%) even though it's objectively the best choice.
  const hasBest = sorted.some(r => r.label === "BEST");
  if (!hasBest) {
    const topNonAvoid = sorted.find(r => r.label !== "AVOID");
    if (topNonAvoid) {
      const idx = sorted.findIndex(r => r.position === topNonAvoid.position);
      if (idx >= 0) sorted[idx] = { ...sorted[idx], label: "BEST" };
    }
  }

  return sorted;
}

/**
 * Find the best recommended position respecting caps and roster state.
 */
function getBestPosition(recs: PositionRecommendation[], combo: PositionCounts, round: number): Position {
  const processed = postProcessRecommendations(recs, combo, round);

  // First pass: prefer anything non-AVOID
  for (const rec of processed) {
    if (rec.label !== "AVOID") return rec.position as Position;
  }

  // All AVOID (noisy data / all caps reached): use strategic heuristic fallback.
  // Respect early QB suppression even here.
  const earlyQBBlocked = combo.QB === 0 && round < 6;
  const preferredOrder: Position[] = earlyQBBlocked
    ? ["WR", "RB", "TE", "QB"]  // Don't rush QB early
    : round < 6
    ? ["WR", "RB", "TE", "QB"]
    : combo.QB === 0
    ? ["QB", "WR", "RB", "TE"]  // Prioritize 1st QB in prime window
    : ["WR", "RB", "TE", "QB"];

  for (const pos of preferredOrder) {
    if (combo[pos] < POSITION_HARD_CAPS[pos]) return pos;
  }
  return "WR";
}

/**
 * Human-readable reason for recommending a position. Context-aware for current round
 * and roster state.
 */
function buildReason(pos: Position, combo: PositionCounts, currentRound: number, totalRounds: number): string {
  const remaining = totalRounds - currentRound + 1;

  // Use real rates from the v2.0 full-field data
  const qbMidRate  = getPositionRoundRate("QB", 9).toFixed(1);   // ~19.8% peak
  const qbEarlyRate = getPositionRoundRate("QB", 1).toFixed(1);  // 6.3%
  const wrR1Rate   = getPositionRoundRate("WR", 1).toFixed(1);   // 17.6%
  const teEarlyRate = getPositionRoundRate("TE", 1).toFixed(1);  // 11.0%
  const teMidRate  = getPositionRoundRate("TE", 5).toFixed(1);   // 21.4%

  const reasons: Record<Position, string> = {
    QB: combo.QB === 0 && currentRound >= 12
      ? "⚠ Must take QB soon — running out of rounds"
      : combo.QB === 0 && currentRound >= 6
      ? `QB window is rounds 6-10 — ${qbMidRate}% advance rate at peak. Take one now`
      : combo.QB === 0
      ? `Wait for rounds 6-10 for QB — ${qbMidRate}% vs only ${qbEarlyRate}% in round 1`
      : combo.QB === 1
      ? "2-QB builds add depth — take a 2nd before QBs are gone"
      : "3+ QB gives diminishing returns",

    RB: combo.RB === 0
      ? "Floor anchor — secure your first RB"
      : combo.RB <= 2
      ? `${combo.RB} RB — build depth, target ${3 - combo.RB} more before round ${Math.min(currentRound + 4, totalRounds)}`
      : combo.RB <= 4
      ? `${remaining} rounds left — RB depth building well`
      : "Sufficient RB depth — pivot to WR/QB ceiling",

    WR: combo.WR === 0
      ? `WR-first at ${wrR1Rate}% advance rate — backbone of best ball`
      : combo.WR <= 3
      ? "WR-heavy builds advance most — keep stacking"
      : combo.WR <= 6
      ? "Strong WR room — continue if value available"
      : "Elite WR corps — fill remaining needs now",

    TE: combo.TE === 0 && remaining <= 4
      ? "⚠ Must take TE to field a legal lineup"
      : combo.TE === 0
      ? `TE round 1 only ${teEarlyRate}% — rounds 3-8 (${teMidRate}%) are better`
      : combo.TE === 1
      ? "2nd TE for bye-week depth is reasonable"
      : "3+ TEs is diminishing returns in best ball",
  };

  return reasons[pos] ?? "";
}

/**
 * Generate contextual key insights based on current roster state, round, and
 * the actual recommended position. Insights are context-aware and non-contradictory.
 *
 * Rules:
 * - Never show "No QB" if the user already has >= 1 QB
 * - Lead with an insight supporting the recommendation
 * - Second insight addresses the most critical OTHER roster concern
 * - Third insight provides advance rate context when meaningful
 */
function buildInsights(
  combo: PositionCounts,
  advanceRate: number,
  round: number,
  totalRounds: number,
  recommendedPos: Position = "WR"
): string[] {
  const insights: string[] = [];
  const total = combo.QB + combo.RB + combo.WR + combo.TE;
  const remaining = totalRounds - round + 1;
  const baseline = TRUE_BASELINES.playoffs;

  const wrR1  = getPositionRoundRate("WR", 1).toFixed(1);
  const rbR1  = getPositionRoundRate("RB", 1).toFixed(1);
  const teR1  = getPositionRoundRate("TE", 1).toFixed(1);
  const qbR1  = getPositionRoundRate("QB", 1).toFixed(1);
  const qbR9  = getPositionRoundRate("QB", 9).toFixed(1);
  const teMid = getPositionRoundRate("TE", 5).toFixed(1);

  const missingQB = combo.QB === 0;
  const missingRB = combo.RB === 0;
  const missingTE = combo.TE === 0;
  const wrPct = total > 0 ? combo.WR / total : 0;

  // ── Round 1, empty roster ────────────────────────────────────────────────
  if (round === 1 && total === 0) {
    insights.push(`BBM IV: WR round 1 = ${wrR1}% advance, RB = ${rbR1}%, TE = ${teR1}% — WR-first is the strongest opening`);
    insights.push(`Skip QB in rounds 1-5 (only ${qbR1}%) — the prime QB window is rounds 6-10 (peaks ${qbR9}%)`);
    return insights;
  }

  // ── Lead insight: directly supports the recommendation ───────────────────
  if (recommendedPos === "WR") {
    if (combo.WR === 0) {
      insights.push(`No WRs yet — WR-first is the highest-advance strategy. Start stacking now`);
    } else if (combo.WR <= 3) {
      insights.push(`WR-heavy builds lead BBM IV advance rates. ${combo.WR} so far — keep stacking`);
    } else if (combo.WR <= 6) {
      insights.push(`${combo.WR} WRs — strong receiving corps. WR-dominant builds consistently outperform`);
    } else {
      insights.push(`${combo.WR} WRs — elite corps. WR ceiling drives best-ball upside`);
    }
  } else if (recommendedPos === "RB") {
    if (missingRB) {
      insights.push(`No RBs yet — floor anchor needed. Top BBM IV builds carry 4-6 RBs through a long season`);
    } else if (combo.RB <= 2) {
      insights.push(`${combo.RB} RB so far — build depth. 4+ RBs hedge injury risk across 20 rounds`);
    } else if (combo.RB <= 4) {
      insights.push(`${combo.RB} RBs — solid floor. Continue building depth before late-round value dries up`);
    } else {
      insights.push(`${combo.RB} RBs — deep backfield. Balancing WR upside with RB floor is key`);
    }
  } else if (recommendedPos === "QB") {
    if (missingQB && round >= 10) {
      insights.push(`⚠ No QB yet and only ${remaining} rounds left — must take one this round`);
    } else if (missingQB) {
      insights.push(`QB window is rounds 6-10 (peaks ${qbR9}%). Act now before the prime spots are gone`);
    } else if (combo.QB === 1) {
      insights.push(`1 QB — a 2nd adds streaming upside. 2-QB builds match top advance-rate compositions`);
    } else {
      insights.push(`${combo.QB}-QB build — solid depth. Stack with WR and RB to maximize upside`);
    }
  } else if (recommendedPos === "TE") {
    if (missingTE && remaining <= 4) {
      insights.push(`⚠ Must take TE soon — ${remaining} rounds left. Legal lineup requires one`);
    } else if (missingTE) {
      insights.push(`Mid-rounds (3-8) are the sweet spot for TE (${teMid}% AR vs ${teR1}% in round 1)`);
    } else if (combo.TE === 1) {
      insights.push(`1 TE — a 2nd gives bye-week coverage and boom upside`);
    } else {
      insights.push(`${combo.TE} TEs — good depth. Shift remaining picks to WR/QB ceiling plays`);
    }
  }

  // ── Second insight: most critical OTHER gap (not already covered) ─────────
  const gapInsights: string[] = [];

  // QB gap — ONLY show if user has 0 QBs (never show "No QB" if they have one)
  if (missingQB && recommendedPos !== "QB") {
    if (round >= 10) {
      gapInsights.push(`⚠ No QB with ${remaining} rounds left — the prime window (rounds 6-10) has passed. Take one immediately`);
    } else if (round >= 5) {
      gapInsights.push(`No QB yet — rounds 6-10 is the prime window (peaks ${qbR9}%). Don't let it slip`);
    } else {
      gapInsights.push(`No QB yet — that's fine. Avoid rounds 1-5 (only ${qbR1}%). Target rounds 6-10 (${qbR9}%)`);
    }
  }

  // RB gap — only relevant early-mid draft
  if (missingRB && recommendedPos !== "RB" && round <= 7) {
    gapInsights.push(`No RBs yet — anchor your floor with at least 1 RB before round 8`);
  }

  // TE gap — only if no TE and getting late
  if (missingTE && recommendedPos !== "TE" && remaining <= 8) {
    gapInsights.push(`No TE yet — rounds 3-8 are the best window (${teMid}%). Start targeting one`);
  }

  // WR lean — if very RB heavy
  if (combo.RB >= 5 && combo.WR < 4 && recommendedPos !== "WR") {
    gapInsights.push(`${combo.RB} RBs / ${combo.WR} WRs — pivot to WR for upside. WR-heavy builds advance most in BBM IV`);
  }

  // TE excess
  if (combo.TE >= 3 && recommendedPos !== "TE") {
    gapInsights.push(`${combo.TE} TEs gives diminishing returns — shift focus to WR and QB ceiling`);
  }

  // QB 2+ with positive QB build note
  if (combo.QB >= 2 && recommendedPos !== "QB") {
    gapInsights.push(`${combo.QB}-QB build — solid QB depth. Finish with WR and RB to build a complete roster`);
  }

  // WR% below floor check (non-QB recommendation)
  if (wrPct < 0.28 && total >= 5 && round <= 12 && recommendedPos !== "WR") {
    gapInsights.push(`WR makes up only ${Math.round(wrPct * 100)}% of picks — BBM IV's top builds are 35-45% WR`);
  }

  if (gapInsights.length > 0) {
    insights.push(gapInsights[0]);
  }

  // ── Third insight: advance rate context ─────────────────────────────────
  if (insights.length < 3 && total >= 4) {
    if (advanceRate >= baseline + 1.5) {
      insights.push(`${advanceRate.toFixed(1)}% advance rate — above the ${baseline.toFixed(1)}% field baseline. Strong composition`);
    } else if (advanceRate < baseline - 1.5 && total >= 6) {
      insights.push(`${advanceRate.toFixed(1)}% is below the ${baseline.toFixed(1)}% baseline — higher-upside positions available`);
    } else if (total >= 8) {
      insights.push(`${advanceRate.toFixed(1)}% advance rate (baseline: ${baseline.toFixed(1)}%) — stay the course`);
    }
  }

  return insights.slice(0, 3);
}

router.post("/advance-rates", (req, res) => {
  const parsed = CalculateAdvanceRatesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body", details: parsed.error.errors });
    return;
  }

  const { picks, currentRound, totalRounds } = parsed.data;
  const combo = buildComboFromPicks(picks);

  const result = getRecommendation(combo, currentRound);
  const processedRecs = postProcessRecommendations(result.recommendations, combo, currentRound);

  // Project the BEST REACHABLE advance rate: find the highest-AR historical composition
  // that is achievable from the current state, filtered to ≥200 teams for reliability.
  const allComps = getCompositions(200);
  const reachableComps = allComps.filter(c =>
    c.QB >= combo.QB && c.RB >= combo.RB &&
    c.WR >= combo.WR && c.TE >= combo.TE &&
    (c.QB + c.RB + c.WR + c.TE) === totalRounds
  );
  // allComps is already sorted by r1_advance_rate desc (highest first)
  const playoffRate = reachableComps[0]?.r1_advance_rate
    ?? processedRecs[0]?.projected_advance_rate
    ?? TRUE_BASELINES.playoffs;
  const recommendedPosition = getBestPosition(result.recommendations, combo, currentRound);

  const insights = buildInsights(combo, playoffRate, currentRound, totalRounds, recommendedPosition);

  const positionLabels: Record<Position, string> = {
    QB: "Quarterback",
    RB: "Running Back",
    WR: "Wide Receiver",
    TE: "Tight End",
  };

  const recommendation = `Take a ${positionLabels[recommendedPosition]} — ${buildReason(recommendedPosition, combo, currentRound, totalRounds)}`;

  const totalPicks = combo.QB + combo.RB + combo.WR + combo.TE;
  let confidence: "high" | "medium" | "low" = "medium";
  if (totalPicks >= 10) confidence = "high";
  else if (totalPicks <= 2) confidence = "low";

  const meta = getMeta();

  res.json({
    predictedAdvanceRate: playoffRate,
    currentPositionCounts: combo,
    recommendation,
    recommendedPosition,
    confidence,
    insights,
    trueBaselines: TRUE_BASELINES,
    dataQuality: {
      note: "Full-field BBM IV 2023 data. 677,376 teams streamed from Underdog public data. Advance = top 2 per 12-team room (16.67% ≈ RotoViz 16.7% ✓).",
      teamsAnalyzed: meta.r1_teams ?? meta.total_teams_analyzed,
      seasonsIncluded: ["BBM IV (2023) — Full Field R1+R2+R3"],
    },
  });
});

router.post("/position-options", (req, res) => {
  const parsed = GetPositionOptionsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body", details: parsed.error.errors });
    return;
  }

  const { picks, currentRound, totalRounds } = parsed.data;
  const combo = buildComboFromPicks(picks);

  const result = getRecommendation(combo, currentRound);
  // Apply roster caps to all 4 position options
  const processedRecs = postProcessRecommendations(result.recommendations, combo, currentRound);

  const totalPicks = combo.QB + combo.RB + combo.WR + combo.TE;
  const currentAdvanceRate = totalPicks === 0
    ? TRUE_BASELINES.playoffs
    : processedRecs[0]?.projected_advance_rate ?? TRUE_BASELINES.playoffs;

  const options = processedRecs.map(rec => ({
    position: rec.position,
    advanceRateIfTaken: rec.projected_advance_rate,
    delta: rec.delta_vs_baseline,
    label: labelToUiCase(rec.label),
    reason: buildReason(rec.position as Position, combo, currentRound, totalRounds),
    roundSpecific: true,
  }));

  const meta = getMeta();

  res.json({
    currentAdvanceRate,
    options,
    trueBaselines: TRUE_BASELINES,
    dataQuality: {
      note: "Full-field BBM IV 2023 data (677,376 teams). Real advance rates — no scaling applied.",
      teamsAnalyzed: meta.r1_teams ?? meta.total_teams_analyzed,
    },
  });
});

/**
 * Compute strategy windows from a rolling preview.
 * Returns round RANGES (roundStart–roundEnd) for each upcoming position need,
 * so the user sees "Take your 2nd WR in rounds 3-5" rather than a specific pick.
 */
function buildStrategyWindows(
  preview: Array<{ round: number; position: Position }>,
  combo: PositionCounts,
  currentRound = 1
): Array<{
  position: Position;
  occurrence: number;
  idealRound: number;
  roundStart: number;
  roundEnd: number;
  label: string;
  priority: "now" | "soon" | "mid" | "late";
  note: string;
}> {
  type StrategyWindow = typeof windows[number];
  const windows: StrategyWindow[] = [];
  const occurrenceCount: Record<Position, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };

  for (const pick of preview) {
    const pos = pick.position;
    occurrenceCount[pos]++;
    const occurrence = occurrenceCount[pos];
    const totalSoFar = (combo[pos] ?? 0) + occurrence;

    const ordinal = occurrence === 1 ? "1st" : occurrence === 2 ? "2nd" : occurrence === 3 ? "3rd" : `${occurrence}th`;
    const label = `${ordinal} ${pos}`;

    // Flexibility window: [slack_before, slack_after] rounds around the ideal pick
    // QB timing is data-precise; RB/WR more flexible
    let slackBefore: number, slackAfter: number;
    if (pos === "QB") {
      slackBefore = 1; slackAfter = 3;
    } else if (pos === "WR") {
      slackBefore = pick.round <= 5 ? 1 : 2;
      slackAfter = pick.round <= 5 ? 2 : 4;
    } else if (pos === "RB") {
      slackBefore = 2; slackAfter = 4;
    } else {
      slackBefore = 2; slackAfter = 3;
    }

    const roundStart = Math.max(currentRound, pick.round - slackBefore);
    const roundEnd   = Math.min(18, pick.round + slackAfter);

    const roundsFromNow = pick.round - currentRound;
    const priority: "now" | "soon" | "mid" | "late" =
      roundsFromNow <= 1 ? "now"  :
      roundsFromNow <= 4 ? "soon" :
      roundsFromNow <= 8 ? "mid"  : "late";

    const qbPeak = getPositionRoundRate("QB", 9).toFixed(1);
    const tePeak = getPositionRoundRate("TE", 5).toFixed(1);
    let note = "";
    if (pos === "QB") {
      note = totalSoFar === 1
        ? `Prime window peaks ~${qbPeak}% AR — don't wait past round 11`
        : `2nd QB: bye-week upside, streaming flexibility`;
    } else if (pos === "WR") {
      note = totalSoFar <= 3
        ? `WR-heavy builds lead BBM advance rates — keep stacking`
        : `Depth rounds out your ${totalSoFar}-receiver corps`;
    } else if (pos === "RB") {
      note = totalSoFar <= 2
        ? `Floor anchor — hedges injury risk and fills weekly lineups`
        : `Additional RB depth for bye weeks`;
    } else {
      note = totalSoFar === 1
        ? `Mid-round TE peaks at ${tePeak}% — secure before round 9`
        : `TE bye-week depth`;
    }

    // Limit: at most 3 occurrences per position in the plan to keep it readable
    if (occurrenceCount[pos] <= 3) {
      windows.push({ position: pos, occurrence, idealRound: pick.round, roundStart, roundEnd, label, priority, note });
    }
  }

  return windows;
}

router.post("/draft-preview", (req, res) => {
  const parsed = GetDraftPreviewBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body", details: parsed.error.errors });
    return;
  }

  const { picks, currentRound, totalRounds, nextPosition } = parsed.data;
  const combo = buildComboFromPicks(picks);

  const nextCombo: PositionCounts = {
    ...combo,
    [nextPosition]: (combo[nextPosition as keyof PositionCounts] ?? 0) + 1,
  };

  const idealRestOfDraft = buildRollingPreview(nextCombo, currentRound + 1, totalRounds);

  const finalCombo: PositionCounts = { ...nextCombo };
  for (const pick of idealRestOfDraft) {
    const pos = pick.position as keyof PositionCounts;
    if (pos in finalCombo) finalCombo[pos]++;
  }

  // Use best-reachable AR (≥200 sample, sorted by advance rate) — same as advance-rates endpoint.
  // Exact matches on specific compositions have noisy samples; best-reachable finds the highest
  // AR composition the user could still achieve given picks already in the bag.
  const reliableComps = getCompositions(200).filter(c =>
    c.QB >= nextCombo.QB &&
    c.RB >= nextCombo.RB &&
    c.WR >= nextCombo.WR &&
    c.TE >= nextCombo.TE &&
    (c.QB + c.RB + c.WR + c.TE) === totalRounds
  );
  const bestComp = reliableComps[0];
  const projectedFinalRate = bestComp?.r1_advance_rate ?? TRUE_BASELINES.playoffs;

  // Show the OPTIMAL reachable composition as the target, not the greedy simulation path.
  // This keeps "Target Build" consistent with the projected advance rate.
  const targetCombo: PositionCounts = bestComp
    ? { QB: bestComp.QB, RB: bestComp.RB, WR: bestComp.WR, TE: bestComp.TE }
    : finalCombo;

  // Build strategy windows: when to target each position (with round ranges)
  const strategyWindows = buildStrategyWindows(idealRestOfDraft, nextCombo, currentRound);

  // Derive the phase-based strategy message
  const qbMidRate = getPositionRoundRate("QB", 9).toFixed(1);
  const nextQBRound = idealRestOfDraft.find(p => p.position === "QB" && nextCombo.QB === 0)?.round;
  const summaries: Record<string, string> = {
    QB: nextCombo.QB === 1
      ? `QB taken — now focus on WR stack through mid-rounds. 2nd QB target: rounds 10-14.`
      : `Going QB now. 2nd QB adds streaming upside. Finish with WR depth and RB floor.`,
    RB: `RB next for floor stability. Then pivot back to WR — WR-heavy builds lead BBM IV advance rates.`,
    WR: nextCombo.WR <= 2
      ? `WR-first strategy continues. Stack WRs early, add QB in rounds 6-10 (${qbMidRate}% peak), fill RB depth.`
      : `Keep stacking WR. ${nextQBRound ? `Target QB around round ${nextQBRound}.` : "Add QB before round 10."}`,
    TE: `TE now opens flexibility for WR/QB later. Secure remaining needs by round 14.`,
  };

  res.json({
    nextPosition,
    projectedFinalAdvanceRate: projectedFinalRate,
    idealRestOfDraft,
    finalPositionCounts: targetCombo,
    strategyWindows,
    summary: summaries[nextPosition] ?? `Taking ${nextPosition} now sets up your ideal draft path.`,
  });
});

/**
 * Rolling preview: for each upcoming round, recommend the best position that:
 * 1. Respects hard caps
 * 2. Fills urgent minimums first
 * 3. Uses roster-state lookup, applying post-processing caps
 * 4. Avoids recommending a position past sensible limits
 */
function buildRollingPreview(
  startCombo: PositionCounts,
  startRound: number,
  totalRounds: number
): Array<{ round: number; position: Position; reason: string }> {
  const result: Array<{ round: number; position: Position; reason: string }> = [];
  const tempCombo: PositionCounts = { ...startCombo };

  const MIN_COUNTS: Record<Position, number> = { QB: 2, RB: 2, WR: 3, TE: 1 };

  for (let r = startRound; r <= totalRounds; r++) {
    const roundsLeft = totalRounds - r + 1;

    // Fill urgent minimums: can't finish the draft without these
    const urgentPos = (["QB", "RB", "WR", "TE"] as Position[]).find(
      pos => tempCombo[pos] < MIN_COUNTS[pos] && roundsLeft <= (MIN_COUNTS[pos] - tempCombo[pos])
    );

    if (urgentPos) {
      tempCombo[urgentPos]++;
      result.push({ round: r, position: urgentPos, reason: buildReason(urgentPos, tempCombo, r, totalRounds) });
      continue;
    }

    // Get lookup recommendations and apply caps
    const lookup = getRecommendation(tempCombo, r);
    const processedRecs = postProcessRecommendations(lookup.recommendations, tempCombo, r);

    // Try lookup preview first (round-specific), then fall back to processed recs
    const previewRound = lookup.preview.find(p => p.round === r);
    let candidates: Array<{ position: Position; ar: number; label: RecommendationLabel }> = [];

    if (previewRound) {
      candidates = [
        {
          position: previewRound.recommended_position as Position,
          ar: previewRound.projected_ar,
          label: "NEUTRAL" as RecommendationLabel
        },
        ...(previewRound.alternatives ?? []).map(a => ({
          position: a.position as Position,
          ar: a.ar,
          label: a.label as RecommendationLabel
        })),
      ];
      // Apply cap post-processing to preview candidates too
      candidates = candidates.map(c => {
        const count = tempCombo[c.position];
        if (count >= POSITION_HARD_CAPS[c.position]) return { ...c, label: "AVOID" as RecommendationLabel };
        return c;
      }).filter(c => c.label !== "AVOID" || candidates.length === 1);
    } else {
      candidates = processedRecs
        .filter(rec => rec.label !== "AVOID")
        .map(rec => ({
          position: rec.position as Position,
          ar: rec.projected_advance_rate,
          label: rec.label,
        }));
    }

    // Pick the best non-AVOID candidate
    let chosen: Position | null = null;
    for (const c of candidates) {
      if (tempCombo[c.position] < POSITION_HARD_CAPS[c.position]) {
        // Don't take 1st QB before round 6 (prime window is rounds 6-10)
        if (c.position === "QB" && tempCombo.QB === 0 && r < 6) continue;
        // Don't take a 2nd QB before round 7 or after round 14
        if (c.position === "QB" && tempCombo.QB >= 1 && (r < 7 || r > 14)) continue;
        // Don't take a 3rd QB before round 9 or after round 15
        if (c.position === "QB" && tempCombo.QB >= 2 && (r < 9 || r > 15)) continue;
        chosen = c.position;
        break;
      }
    }

    // Fallback: pick first non-capped position in WR/RB/TE/QB priority
    if (!chosen) {
      for (const pos of ["WR", "RB", "TE", "QB"] as Position[]) {
        if (tempCombo[pos] < POSITION_HARD_CAPS[pos]) { chosen = pos; break; }
      }
    }

    const finalPos = chosen ?? "WR";
    tempCombo[finalPos]++;
    result.push({ round: r, position: finalPos, reason: buildReason(finalPos, tempCombo, r, totalRounds) });
  }

  return result;
}

// Source label is sourced from (in priority order):
//   1) ADP_SOURCE_LABEL env var
//   2) an `adp-source.json` sidecar that the updater writes alongside
//      adp2025.json (so the running server reflects whichever feed last
//      refreshed the data — FantasyCalc, a curated snapshot, etc.)
//   3) a hardcoded fallback describing the in-repo curated snapshot
// The sidecar is re-checked whenever the ADP file's mtime changes.
let adpSourceLabel = "Underdog BBM 2025 (curated snapshot)";
function refreshAdpSourceLabel(): void {
  if (process.env.ADP_SOURCE_LABEL) { adpSourceLabel = process.env.ADP_SOURCE_LABEL; return; }
  if (!adpPath) return;
  const sidecar = path.join(path.dirname(adpPath), "adp-source.json");
  try {
    const parsed = JSON.parse(readFileSync(sidecar, "utf-8"));
    if (parsed && typeof parsed.label === "string" && parsed.label.length > 0) {
      adpSourceLabel = parsed.label;
    }
  } catch { /* sidecar absent — keep current label */ }
}
refreshAdpSourceLabel();

// Personal ADP override: when a signed-in user has connected their
// Underdog account, prefer their cached snapshot over the shared one.
// Returns null for anonymous users or users without a snapshot.
async function tryUserAdp(req: import("express").Request): Promise<{
  players: AdpPlayer[];
  label: string;
  fetchedAt: string;
} | null> {
  try {
    const auth = getAuth(req);
    const userId = auth?.sessionClaims?.userId || auth?.userId;
    if (!userId) return null;
    return await getUserAdpSnapshot(userId);
  } catch {
    return null;
  }
}

router.get("/adp", async (req, res) => {
  refreshAdpIfChanged();
  const personal = await tryUserAdp(req);
  if (personal) {
    res.json({
      players: personal.players,
      total: personal.players.length,
      source: personal.label,
      updatedAt: personal.fetchedAt,
      personal: true,
    });
    return;
  }
  res.json({
    players: adpList,
    total: adpList.length,
    source: adpSourceLabel,
    updatedAt: adpMtimeMs > 0 ? new Date(adpMtimeMs).toISOString() : null,
    personal: false,
  });
});

/**
 * GET /api/draft/adp/meta
 * Lightweight endpoint the UI polls to render an "ADP updated: <date>"
 * indicator without re-downloading the full player list.
 */
router.get("/adp/meta", async (req, res) => {
  refreshAdpIfChanged();
  const STALE_DAYS = 7;
  const personal = await tryUserAdp(req);
  if (personal) {
    const ageDays = (Date.now() - new Date(personal.fetchedAt).getTime()) / (1000 * 60 * 60 * 24);
    res.json({
      updatedAt: personal.fetchedAt,
      total: personal.players.length,
      source: personal.label,
      ageDays: Number(ageDays.toFixed(2)),
      stale: ageDays > STALE_DAYS,
      staleThresholdDays: STALE_DAYS,
      personal: true,
    });
    return;
  }
  const ageDays = adpMtimeMs > 0 ? (Date.now() - adpMtimeMs) / (1000 * 60 * 60 * 24) : null;
  res.json({
    updatedAt: adpMtimeMs > 0 ? new Date(adpMtimeMs).toISOString() : null,
    total: adpList.length,
    source: adpSourceLabel,
    ageDays: ageDays === null ? null : Number(ageDays.toFixed(2)),
    stale: ageDays !== null && ageDays > STALE_DAYS,
    staleThresholdDays: STALE_DAYS,
    personal: false,
  });
});

/**
 * POST /api/draft/top-compositions
 * Returns top 3 reachable compositions by advance rate given current picks.
 */
router.post("/top-compositions", (req, res) => {
  const { picks, totalRounds = 18 } = req.body as { picks?: Array<{ position: string }>; totalRounds?: number };
  const combo = buildComboFromPicks(picks ?? []);
  const allComps = getCompositions(200);
  const reachable = allComps.filter(c =>
    c.QB >= combo.QB && c.RB >= combo.RB &&
    c.WR >= combo.WR && c.TE >= combo.TE &&
    (c.QB + c.RB + c.WR + c.TE) === totalRounds
  );
  const top3 = reachable.slice(0, 3).map(c => ({
    QB: c.QB, RB: c.RB, WR: c.WR, TE: c.TE,
    build: `${c.QB}-${c.RB}-${c.WR}-${c.TE}`,
    advanceRate: c.r1_advance_rate,
    teams: c.total_teams,
  }));
  res.json({ topCompositions: top3, currentCombo: combo });
});

/**
 * GET /api/draft/similar-teams?build=QB-RB-WR-TE&totalRounds=18
 * Find historical BBM compositions similar to the user's final draft build.
 * Returns top 20 most similar compositions across all BBM seasons with R1/R2/R3 advance rates.
 */
router.get("/similar-teams", (req, res) => {
  const buildParam = req.query.build as string;
  const totalRounds = parseInt((req.query.totalRounds as string) ?? "18");

  if (!buildParam) {
    res.status(400).json({ error: "build required (format: QB-RB-WR-TE, e.g. 2-5-8-3)" });
    return;
  }

  const parts = buildParam.split("-").map(Number);
  if (parts.length !== 4 || parts.some(isNaN)) {
    res.status(400).json({ error: "Invalid build format. Use QB-RB-WR-TE (e.g. 2-5-8-3)" });
    return;
  }

  const [QB, RB, WR, TE] = parts;

  const seasonFiles = [
    { key: "BBM2", label: "BBM II (2021)", year: 2021, file: "bbmData_BBM2.json" },
    { key: "BBM3", label: "BBM III (2022)", year: 2022, file: "bbmData_BBM3.json" },
    { key: "BBM4", label: "BBM IV (2023)", year: 2023, file: "bbmData_BBM4.json" },
    { key: "BBM5", label: "BBM V (2024)", year: 2024, file: "bbmData_BBM5.json" },
  ];

  type SimilarTeam = {
    season: string; label: string; year: number; build: string;
    QB: number; RB: number; WR: number; TE: number;
    r1Teams: number; r1AdvanceRate: number;
    r2AdvanceRate: number | null; r3AdvanceRate: number | null;
    distance: number; similarities: string[]; isExact: boolean;
  };
  const results: SimilarTeam[] = [];

  for (const { key, label, year, file } of seasonFiles) {
    const candidates = [
      path.join(__dirname, file),
      path.join(__dirname, `../../src/lib/${file}`),
      path.join(__dirname, `../src/lib/${file}`),
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let rawData: any = null;
    for (const c of candidates) {
      try { rawData = JSON.parse(readFileSync(c, "utf-8")); break; } catch { /* try next */ }
    }
    if (!rawData) continue;

    const comps: Record<string, unknown>[] = rawData.compositions ?? [];
    for (const c of comps) {
      const cQB = Number(c.QB ?? c.qbCount ?? 0);
      const cRB = Number(c.RB ?? c.rbCount ?? 0);
      const cWR = Number(c.WR ?? c.wrCount ?? 0);
      const cTE = Number(c.TE ?? c.teCount ?? 0);
      const total = cQB + cRB + cWR + cTE;

      if (total !== totalRounds) continue;

      const dist = Math.abs(cQB - QB) + Math.abs(cRB - RB) + Math.abs(cWR - WR) + Math.abs(cTE - TE);
      if (dist > 4) continue;

      const r1Teams = Number(c.r1_teams ?? c.sampleSize ?? 0);
      if (r1Teams < 30) continue;

      const r1AR = Number(c.r1_advance_rate ?? c.advanceRate ?? 0);
      const r2AR = c.r2_advance_rate != null ? Number(c.r2_advance_rate) : null;
      const r3AR = c.r3_advance_rate != null ? Number(c.r3_advance_rate) : null;

      const similarities: string[] = [];
      if (dist === 0) {
        similarities.push(`Exact match — same ${QB}-${RB}-${WR}-${TE} build`);
      } else {
        if (cQB === QB) similarities.push(`Same QB count (${QB})`);
        if (cWR === WR) similarities.push(`Same WR count (${WR})`);
        if (cRB === RB) similarities.push(`Same RB count (${RB})`);
      }
      if (cWR >= 7) similarities.push(`WR-heavy (${cWR} receivers)`);
      if (cQB >= 3) similarities.push(`3+ QB build`);
      if (dist > 0 && similarities.length === 0) similarities.push(`Close variant (${dist}-position difference)`);

      results.push({
        season: key, label, year,
        build: `${cQB}-${cRB}-${cWR}-${cTE}`,
        QB: cQB, RB: cRB, WR: cWR, TE: cTE,
        r1Teams, r1AdvanceRate: r1AR, r2AdvanceRate: r2AR, r3AdvanceRate: r3AR,
        distance: dist, similarities, isExact: dist === 0,
      });
    }
  }

  results.sort((a, b) => {
    if (a.distance !== b.distance) return a.distance - b.distance;
    return b.r1Teams - a.r1Teams;
  });

  res.json({
    similarTeams: results.slice(0, 20),
    userBuild: { QB, RB, WR, TE, build: buildParam },
    totalFound: results.length,
    trueBaseline: TRUE_BASELINES.playoffs,
  });
});

// ─── Filter-engine endpoints ────────────────────────────────────────────────────
// These are prefixed with /filter- and use the RotoViz-style per-team
// round data rather than the composition-lookup approach.

type FilterPickInput = { position: string; round: number };

type AdvisorMode = "auto" | "manual";
type QBPlan = "1QB" | "2QB" | "early" | "balanced" | "late" | "punt" | "open";
type RBPlan = "zero" | "hero" | "balanced" | "anchor" | "open";
type WRPlan = "heavy" | "balanced" | "robust" | "open";
type TEPlan = "elite" | "balanced" | "late" | "punt" | "open";
type ParsedConstraints = {
  positionFloors?:   Partial<Record<"QB"|"RB"|"WR"|"TE", number>>;
  positionCeilings?: Partial<Record<"QB"|"RB"|"WR"|"TE", number>>;
  qbPlan?: QBPlan;
  rbPlan?: RBPlan;
  wrPlan?: WRPlan;
  tePlan?: TEPlan;
  qb2ByRound?: number;
  te1ByRound?: number;
};

const QB_PLAN_VALUES: ReadonlySet<QBPlan> = new Set(["1QB","2QB","early","balanced","late","punt","open"]);
const RB_PLAN_VALUES: ReadonlySet<RBPlan> = new Set(["zero","hero","balanced","anchor","open"]);
const WR_PLAN_VALUES: ReadonlySet<WRPlan> = new Set(["heavy","balanced","robust","open"]);
const TE_PLAN_VALUES: ReadonlySet<TEPlan> = new Set(["elite","balanced","late","punt","open"]);

function parseConstraints(raw: unknown): ParsedConstraints | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: ParsedConstraints = {};
  const pickPosMap = (v: unknown): Partial<Record<"QB"|"RB"|"WR"|"TE", number>> | undefined => {
    if (!v || typeof v !== "object") return undefined;
    const o: Partial<Record<"QB"|"RB"|"WR"|"TE", number>> = {};
    for (const p of ["QB","RB","WR","TE"] as const) {
      const n = (v as Record<string, unknown>)[p];
      if (typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 18) o[p] = Math.round(n);
    }
    return Object.keys(o).length > 0 ? o : undefined;
  };
  const f = pickPosMap(r.positionFloors);
  const c = pickPosMap(r.positionCeilings);
  if (f) out.positionFloors = f;
  if (c) out.positionCeilings = c;
  if (typeof r.qbPlan === "string" && QB_PLAN_VALUES.has(r.qbPlan as QBPlan)) out.qbPlan = r.qbPlan as QBPlan;
  if (typeof r.rbPlan === "string" && RB_PLAN_VALUES.has(r.rbPlan as RBPlan)) out.rbPlan = r.rbPlan as RBPlan;
  if (typeof r.wrPlan === "string" && WR_PLAN_VALUES.has(r.wrPlan as WRPlan)) out.wrPlan = r.wrPlan as WRPlan;
  if (typeof r.tePlan === "string" && TE_PLAN_VALUES.has(r.tePlan as TEPlan)) out.tePlan = r.tePlan as TEPlan;
  const clampRoundField = (v: unknown): number | undefined => {
    if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
    return Math.max(1, Math.min(18, Math.round(v)));
  };
  const q2 = clampRoundField(r.qb2ByRound); if (q2 !== undefined) out.qb2ByRound = q2;
  const t1 = clampRoundField(r.te1ByRound); if (t1 !== undefined) out.te1ByRound = t1;
  const hasAnyPlan =
    (out.qbPlan && out.qbPlan !== "open") || (out.rbPlan && out.rbPlan !== "open") ||
    (out.wrPlan && out.wrPlan !== "open") || (out.tePlan && out.tePlan !== "open");
  const hasAny =
    out.positionFloors || out.positionCeilings ||
    hasAnyPlan ||
    out.qb2ByRound !== undefined || out.te1ByRound !== undefined;
  return hasAny ? out : undefined;
}

function parseFilterBody(body: unknown): {
  picks: PickForFilter[];
  seasons: string[] | undefined;
  currentRound: number;
  totalRounds: number;
  mode: AdvisorMode;
  targetBuild?: string;
  manualConstraints?: ParsedConstraints;
} | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const rawPicks = Array.isArray(b.picks) ? b.picks : [];
  const picks: PickForFilter[] = rawPicks
    .filter((p: unknown): p is FilterPickInput =>
      p !== null && typeof p === "object" &&
      typeof (p as FilterPickInput).position === "string" &&
      typeof (p as FilterPickInput).round === "number" &&
      Number.isFinite((p as FilterPickInput).round)
    )
    .map((p: FilterPickInput) => ({ position: p.position.toUpperCase(), round: Math.max(1, Math.min(18, Math.round(p.round))) }));
  const seasons = Array.isArray(b.seasons)
    ? (b.seasons as unknown[]).filter(s => s !== null && s !== undefined).map(s => String(s).toUpperCase())
    : undefined;
  const clampRound = (n: unknown, fallback: number): number => {
    if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
    return Math.max(1, Math.min(18, Math.round(n)));
  };
  const totalRounds = clampRound(b.totalRounds, 18);
  let currentRound = clampRound(b.currentRound, picks.length + 1);
  if (currentRound > totalRounds) currentRound = totalRounds;
  const mode: AdvisorMode = b.mode === "manual" ? "manual" : "auto";
  const targetBuild = typeof b.targetBuild === "string" && /^\d+-\d+-\d+-\d+$/.test(b.targetBuild)
    ? b.targetBuild
    : undefined;
  const manualConstraints = parseConstraints(b.manualConstraints);
  return { picks, seasons, currentRound, totalRounds, mode, targetBuild, manualConstraints };
}

/**
 * POST /api/draft/filter-advance-rate
 * Computes advance rate from teams that made the same picks in the same rounds.
 */
router.post("/filter-advance-rate", (req, res) => {
  if (!checkConcurrency(res)) return;
  const ck = cacheKeyFor(req.body);
  const hit = getCached(ck);
  if (hit) { res.json(hit); return; }

  const parsed = parseFilterBody(req.body);
  if (!parsed) { res.status(400).json({ error: "Invalid request body" }); return; }
  const { picks, seasons } = parsed;

  const available = getLoadedSeasonKeys();
  if (available.length === 0) {
    const rate = TRUE_BASELINES.playoffs;
    res.json({
      predictedAdvanceRate: rate,
      advanceRate: rate,
      populationSize: 0,
      advancingCount: 0,
      seasonsUsed: [],
      lowSample: true,
      filterDataAvailable: false,
      note: "Filter data not yet generated — run scripts/process-bbm-filter-data.mjs",
    });
    return;
  }

  activeConcurrent++;
  try {
    const conditions = picksToConditions(picks);
    const result = applyFilters(conditions, seasons);
    const rate = result.count > 0 ? result.advanceRate : TRUE_BASELINES.playoffs;
    const data = {
      predictedAdvanceRate: rate,
      advanceRate: rate,
      populationSize: result.count,
      advancingCount: result.advancingCount,
      totalTeams: result.totalTeams,
      seasonsUsed: result.seasonsUsed,
      lowSample: result.lowSample,
      filterDataAvailable: true,
      conditionsApplied: conditions.length,
      baseline: TRUE_BASELINES.playoffs,
    };
    setCached(ck, data);
    res.json(data);
  } finally {
    activeConcurrent--;
  }
});

/**
 * POST /api/draft/filter-position-options
 * For each of the 4 positions, hypothetically adds a pick at currentRound and
 * computes the filtered advance rate. Returns per-position labels and rates.
 */
router.post("/filter-position-options", (req, res) => {
  if (!checkConcurrency(res)) return;
  const ck = cacheKeyFor(req.body);
  const hit = getCached(ck);
  if (hit) { res.json(hit); return; }

  const parsed = parseFilterBody(req.body);
  if (!parsed) { res.status(400).json({ error: "Invalid request body" }); return; }
  const { picks, seasons, currentRound } = parsed;

  const available = getLoadedSeasonKeys();
  const filterDataAvailable = available.length > 0;

  // Fall back to composition-lookup labels when filter data isn't loaded yet
  if (!filterDataAvailable) {
    const combo = buildComboFromPicks(picks);
    const result = getRecommendation(combo, currentRound);
    const recs = postProcessRecommendations(result.recommendations, combo, currentRound);
    res.json({
      options: recs.map(rec => ({
        position: rec.position,
        advanceRateIfTaken: rec.projected_advance_rate,
        delta: rec.delta_vs_baseline,
        label: labelToUiCase(rec.label),
        reason: buildReason(rec.position as Position, combo, currentRound, 18),
        populationSize: 0,
        roundSpecific: true,
      })),
      currentAdvanceRate: TRUE_BASELINES.playoffs,
      populationSize: 0,
      filterDataAvailable: false,
      baseline: TRUE_BASELINES.playoffs,
    });
    return;
  }

  const baseConds = picksToConditions(picks);
  const POSITIONS_ORDER: Position[] = ["QB", "RB", "WR", "TE"];

  // Compute base advance rate (current picks without any hypothetical next pick)
  const baseResult = applyFilters(baseConds, seasons);
  const baseRate = baseResult.count > 0 ? baseResult.advanceRate : TRUE_BASELINES.playoffs;

  // Compute advance rate for each position if taken next
  const optionRates: Array<{ position: Position; rate: number; count: number }> = [];
  for (const pos of POSITIONS_ORDER) {
    const hyp = hypotheticalCondition(picks, pos, currentRound);
    const conds = hyp ? [...baseConds, hyp] : baseConds;
    const r = applyFilters(conds, seasons);
    optionRates.push({ position: pos, rate: r.count > 0 ? r.advanceRate : baseRate, count: r.count });
  }

  // Assign labels: BEST (highest), NEUTRAL (within 1%), CAUTION (1-3% below), AVOID (>3% below)
  const maxRate = Math.max(...optionRates.map(o => o.rate));

  // Also apply existing hard-cap / round-based AVOID rules
  const combo = buildComboFromPicks(picks);
  const result = getRecommendation(combo, currentRound);
  const processedRecs = postProcessRecommendations(result.recommendations, combo, currentRound);
  const avoidSet = new Set(processedRecs.filter(r => r.label === "AVOID").map(r => r.position as string));

  const options = optionRates.map(({ position, rate, count }) => {
    let label: string;
    if (avoidSet.has(position)) {
      label = "Avoid";
    } else {
      const diff = maxRate - rate;
      if (diff <= 0.3) label = "Best";
      else if (diff <= 1.0) label = "Neutral";
      else if (diff <= 3.0) label = "Caution";
      else label = "Avoid";
    }

    // Highest rate gets "Best" (tie: first in POSITIONS_ORDER wins)
    if (rate === maxRate && !avoidSet.has(position)) label = "Best";

    return {
      position,
      advanceRateIfTaken: rate,
      delta: parseFloat((rate - TRUE_BASELINES.playoffs).toFixed(2)),
      label,
      reason: buildReason(position, combo, currentRound, 18),
      populationSize: count,
      roundSpecific: true,
    };
  });

  const data = {
    options,
    currentAdvanceRate: baseRate,
    populationSize: baseResult.count,
    totalTeams: baseResult.totalTeams,
    seasonsUsed: baseResult.seasonsUsed,
    lowSample: baseResult.lowSample,
    filterDataAvailable: true,
    baseline: TRUE_BASELINES.playoffs,
  };
  setCached(ck, data);
  res.json(data);
});

/**
 * POST /api/draft/filter-top-builds
 * Returns top compositions (by advance rate) from within the filtered population.
 * Mirrors /top-compositions but uses filter data rather than global composition lookup.
 */
router.post("/filter-top-builds", (req, res) => {
  if (!checkConcurrency(res)) return;
  const ck = cacheKeyFor(req.body);
  const hit = getCached(ck);
  if (hit) { res.json(hit); return; }

  const parsed = parseFilterBody(req.body);
  if (!parsed) { res.status(400).json({ error: "Invalid request body" }); return; }
  const { picks, seasons, totalRounds } = parsed;

  const available = getLoadedSeasonKeys();
  if (available.length === 0) {
    // Fallback to composition-lookup top-compositions
    const combo = buildComboFromPicks(picks);
    const allComps = getCompositions(200);
    const reachable = allComps.filter(c =>
      c.QB >= combo.QB && c.RB >= combo.RB &&
      c.WR >= combo.WR && c.TE >= combo.TE &&
      (c.QB + c.RB + c.WR + c.TE) === totalRounds
    );
    const top3 = reachable.slice(0, 3).map(c => ({
      QB: c.QB, RB: c.RB, WR: c.WR, TE: c.TE,
      build: `${c.QB}-${c.RB}-${c.WR}-${c.TE}`,
      advanceRate: c.r1_advance_rate ?? 0,
      teams: c.r1_teams ?? 0,
      advancing: 0,
    }));
    res.json({
      topCompositions: top3,
      currentCombo: buildComboFromPicks(picks),
      populationSize: 0,
      filterDataAvailable: false,
    });
    return;
  }

  const conditions = picksToConditions(picks);
  const result = applyFiltersWithCompositions(conditions, seasons);

  // Filter to builds that match totalRounds total picks
  const validBuilds = result.topCompositions
    .filter(c => (c.QB + c.RB + c.WR + c.TE) === totalRounds)
    .slice(0, 3)
    .map(c => ({
      QB: c.QB, RB: c.RB, WR: c.WR, TE: c.TE,
      build: c.build,
      advanceRate: c.advanceRate,
      teams: c.teams,
      advancing: c.advancing,
    }));

  // If no valid builds in filtered set (e.g. very early in draft), fall back to
  // global reachable compositions
  let topCompositions = validBuilds;
  if (topCompositions.length === 0) {
    const combo = buildComboFromPicks(picks);
    const allComps = getCompositions(100);
    const reachable = allComps.filter(c =>
      c.QB >= combo.QB && c.RB >= combo.RB &&
      c.WR >= combo.WR && c.TE >= combo.TE &&
      (c.QB + c.RB + c.WR + c.TE) === totalRounds
    );
    topCompositions = reachable.slice(0, 3).map(c => ({
      QB: c.QB, RB: c.RB, WR: c.WR, TE: c.TE,
      build: `${c.QB}-${c.RB}-${c.WR}-${c.TE}`,
      advanceRate: c.r1_advance_rate ?? 0,
      teams: c.r1_teams ?? 0,
      advancing: 0,
    }));
  }

  const data = {
    topCompositions,
    currentCombo: buildComboFromPicks(picks),
    populationSize: result.count,
    totalTeams: result.totalTeams,
    seasonsUsed: result.seasonsUsed,
    lowSample: result.lowSample,
    filterDataAvailable: true,
    baseline: TRUE_BASELINES.playoffs,
  };
  setCached(ck, data);
  res.json(data);
});

router.get("/historical-data", (req, res) => {
  // Parse ?seasons= param (comma-separated keys, e.g. "BBM2,BBM3,BBM4,BBM5")
  // Default: all seasons
  const rawSeasons = req.query.seasons as string | undefined;
  const requestedKeys = rawSeasons
    ? rawSeasons.split(",").map(s => s.trim().toUpperCase()).filter(k => ALL_SEASON_KEYS.includes(k as typeof ALL_SEASON_KEYS[number]))
    : [...ALL_SEASON_KEYS];

  const activeKeys = requestedKeys.length > 0 ? requestedKeys : [...ALL_SEASON_KEYS];

  try {
    const { seasons, combined } = loadAndMergeSeasons(activeKeys);

    // Also pull BBM IV full-field data for the existing recommendation engine
    const meta = getMeta();
    const insights = getKeyInsights();

    // Build per-season summary for the UI
    const seasonSummaries: Record<string, { label: string; year: number; totalTeams: number; advanceRate: number }> = {};
    for (const s of seasons) {
      seasonSummaries[s.key] = {
        label: s.label,
        year: s.year,
        totalTeams: s.totalTeams,
        advanceRate: s.advanceRate,
      };
    }

    res.json({
      // Main composition data (merged from requested seasons)
      data: combined.compositions.sort((a, b) => b.advanceRate - a.advanceRate),
      totalTeams: combined.totalTeams,
      overallAdvanceRate: TRUE_BASELINES.playoffs,
      trueBaselines: TRUE_BASELINES,

      // Available and active seasons
      availableSeasons: ALL_SEASON_KEYS.map(k => ({
        key: k,
        label: { BBM2: "BBM II (2021)", BBM3: "BBM III (2022)", BBM4: "BBM IV (2023)", BBM5: "BBM V (2024)" }[k] ?? k,
        year: { BBM2: 2021, BBM3: 2022, BBM4: 2023, BBM5: 2024 }[k] ?? 0,
      })),
      activeSeasons: activeKeys,
      seasonSummaries,

      // Round rates (merged across active seasons)
      roundPositionRates: Object.fromEntries(
        Object.entries(combined.roundPositionRates)
          .filter(([r]) => parseInt(r) >= 1 && parseInt(r) <= 18)
          .map(([round, rates]) => [
            round,
            Object.fromEntries(
              Object.entries(rates).map(([pos, rate]) => [
                pos,
                { advanceRate: rate }
              ])
            )
          ])
      ),

      // Per-season round rates for comparison view
      perSeasonRoundRates: Object.fromEntries(
        seasons.map(s => [
          s.key,
          Object.fromEntries(
            Object.entries(s.roundPositionRates)
              .filter(([r]) => parseInt(r) >= 1 && parseInt(r) <= 18)
              .map(([round, rates]) => [
                round,
                Object.fromEntries(
                  Object.entries(rates).map(([pos, rate]) => [pos, { advanceRate: rate }])
                )
              ])
          )
        ])
      ),

      lastUpdated: meta.generated_at?.split("T")[0] ?? new Date().toISOString().split("T")[0],
      keyInsights: insights,

      dataQuality: {
        datasetType: "Full field R1 data — multi-season",
        teamsAnalyzed: combined.totalTeams,
        note: `Real full-field advance rates across ${activeKeys.join(", ")}. R1 advance = top 2 per 12-team room (16.67%). Validated against RotoViz 16.7% baseline ✓`,
        rotoVizBaselines: {
          source: "RotoViz Underdog Best Ball Roster Construction Explorer",
          seasons: "BBM II-V (2021-2024)",
          playoffs: 16.7,
          semiFinals: 1.28,
          finals: 0.08,
        },
      },
    });
  } catch (err) {
    console.error("[historical-data] Error loading season data:", err);
    res.status(500).json({ error: "Failed to load historical data", details: String(err) });
  }
});

/**
 * POST /api/draft/live-advisor
 * Smart pick-by-pick advisor: tests all 4 positions as the next pick, returns
 * advance rates + top builds for each option. Auto-broadens filters when sample
 * is small, and switches to composition-guide mode after round 12.
 */
router.post("/live-advisor", async (req, res) => {
  if (!checkConcurrency(res)) return;
  const ck = cacheKeyFor(req.body);
  const hit = getCached(ck);
  if (hit) { res.json(hit); return; }

  const parsed = parseFilterBody(req.body);
  if (!parsed) { res.status(400).json({ error: "Invalid request body" }); return; }
  const { picks, seasons, currentRound, totalRounds, mode, targetBuild, manualConstraints } = parsed;

  const available = getLoadedSeasonKeys();
  if (available.length === 0) {
    res.json({
      phase: "round-specific",
      filterMode: "exact",
      sampleQuality: "insufficient",
      matchingTeams: 0,
      currentAdvanceRate: TRUE_BASELINES.playoffs,
      baseline: TRUE_BASELINES.playoffs,
      nextPickOptions: [],
      mode: parsed.mode,
      committedTarget: null,
      retargeted: false,
      sampleTooSmall: true,
      lotteryBuild: null,
      manualWarning: null,
      lockedExclusions: [],
      filterDataAvailable: false,
      note: "Filter data not yet generated — run scripts/process-bbm-filter-data.mjs",
    });
    return;
  }

  activeConcurrent++;
  try {
    const { computeLiveAdvisor } = await import("../lib/liveAdvisor.js");
    const result = computeLiveAdvisor(picks, currentRound, totalRounds, seasons, {
      mode,
      targetBuild,
      manualConstraints,
    });
    const data = { ...result, filterDataAvailable: true };
    setCached(ck, data);
    res.json(data);
  } catch (err) {
    console.error("[live-advisor] Error:", err);
    res.status(500).json({ error: "Live advisor computation failed", details: String(err) });
  } finally {
    activeConcurrent--;
  }
});

export default router;
