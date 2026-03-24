import { Router, type IRouter } from "express";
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

// Pre-load season files at startup
preloadAllSeasons();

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
  if (delta >= 1.5) return "BEST";
  if (delta >= 0)   return "NEUTRAL";
  if (delta >= -2)  return "CAUTION";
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

    // Step 3: Soft cap — downgrade normalized label by one tier
    if (count >= POSITION_SOFT_CAPS[pos]) {
      const downgrade: Record<RecommendationLabel, RecommendationLabel> = {
        BEST: "NEUTRAL", NEUTRAL: "CAUTION", CAUTION: "AVOID", AVOID: "AVOID",
      };
      label = downgrade[label];
    }

    // Step 4: Early QB suppression (rounds 1-5, no QB yet)
    // QB round 3 shows 20.5% AR due to selection bias — elite WR-first teams happened to
    // take QB there. Strategic advice is always to wait for rounds 6-10.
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

    return { ...rec, label };
  });

  const labelOrder: Record<RecommendationLabel, number> = { BEST: 0, NEUTRAL: 1, CAUTION: 2, AVOID: 3 };
  return processed.sort((a, b) => labelOrder[a.label] - labelOrder[b.label]);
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
 * the actual recommended position. Insights lead with context supporting the
 * recommendation and address the most critical roster gap.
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

  // Real rates from the v2.0 677K-team full-field dataset
  const wrR1  = getPositionRoundRate("WR", 1).toFixed(1);   // 17.6%
  const rbR1  = getPositionRoundRate("RB", 1).toFixed(1);   // 16.4%
  const teR1  = getPositionRoundRate("TE", 1).toFixed(1);   // 11.0%
  const qbR1  = getPositionRoundRate("QB", 1).toFixed(1);   // 6.3%
  const qbR9  = getPositionRoundRate("QB", 9).toFixed(1);   // ~19.8%
  const baseline = TRUE_BASELINES.playoffs; // 16.67%

  // ── Round 1 (empty roster): always show the core opening data ────────────
  if (round === 1 && total === 0) {
    insights.push(
      `BBM IV: WR round 1 = ${wrR1}% advance, RB = ${rbR1}%, TE = ${teR1}% — WR-first is the strongest opening`
    );
    insights.push(
      `Avoid QB round 1 (only ${qbR1}%) — target rounds 6-10 where QB peaks at ${qbR9}%`
    );
    return insights;
  }

  // ── Roster gap detection (most pressing needs first) ─────────────────────
  const needsFirstRB = combo.RB === 0 && round >= 2;
  const needsFirstQB = combo.QB === 0;
  const wrPct = total > 0 ? combo.WR / total : 0;

  // ── Lead with an insight supporting the recommendation ───────────────────
  if (recommendedPos === "RB" && needsFirstRB) {
    insights.push(`No RBs yet — RBs anchor lineup consistency. Top BBM IV builds carry 4-6 RBs for the long season`);
  } else if (recommendedPos === "RB" && combo.RB <= 2) {
    insights.push(`${combo.RB} RB — floor depth building. 4+ RBs hedge injury risk through a 20-round season`);
  } else if (recommendedPos === "WR" && combo.WR <= 3) {
    insights.push(`WR-first / WR-heavy is the highest-advance strategy in BBM IV — keep stacking`);
  } else if (recommendedPos === "WR" && combo.WR > 3) {
    insights.push(`${combo.WR} WRs — strong receiving corps. WR-dominant builds lead BBM IV advance rates`);
  } else if (recommendedPos === "QB" && needsFirstQB) {
    const urgency = round >= 10 ? "⚠ Running out of rounds — " : "";
    insights.push(`${urgency}QB window is rounds 6-10 (peaks ${qbR9}%). Target a starter before the run begins`);
  } else if (recommendedPos === "QB" && combo.QB === 1) {
    insights.push(`1 QB — a 2nd QB adds weekly upside. 2-QB builds match the top advance-rate compositions`);
  } else if (recommendedPos === "TE" && combo.TE === 0) {
    insights.push(`Securing your first TE now — mid-rounds (3-8) yield ${getPositionRoundRate("TE", 5).toFixed(1)}% vs only ${teR1}% in round 1`);
  }

  // ── Second insight: most critical roster gap not already covered ──────────
  if (insights.length < 2) {
    if (needsFirstQB && round >= 5 && recommendedPos !== "QB") {
      if (round <= 9) {
        insights.push(`No QB — rounds 6-10 is the prime window (peaks ${qbR9}%). Don't miss it`);
      } else if (round <= 14) {
        insights.push(`⚠ No QB yet — the optimal rounds 6-10 window has passed. Take one now`);
      }
    } else if (needsFirstRB && recommendedPos !== "RB" && round <= 6) {
      insights.push(`No RBs yet — anchor your lineup with a RB before the value dries up`);
    } else if (combo.RB >= 6 && combo.WR < 5) {
      insights.push(`${combo.RB} RBs / ${combo.WR} WRs — pivot to WR. Volume outperforms RB-heavy builds in BBM IV`);
    } else if (combo.TE >= 3) {
      insights.push(`${combo.TE} TEs is diminishing returns — shift picks to WR and QB for upside`);
    } else if (wrPct < 0.30 && remaining > 5 && total >= 4 && round <= 12) {
      insights.push(`WR% is below 30% — BBM IV's top advance compositions are WR-dominant`);
    } else if (combo.QB >= 2) {
      insights.push(`${combo.QB}-QB build — solid depth. Focus remaining picks on WR and RB floor`);
    } else if (needsFirstQB && round < 5) {
      insights.push(`Avoid QB round 1 (${qbR1}%) — wait for rounds 6-10 where QB peaks at ${qbR9}%`);
    }
  }

  // ── Third insight: advance rate context ──────────────────────────────────
  if (insights.length < 3 && total >= 4) {
    if (advanceRate >= baseline + 1.5) {
      insights.push(
        `${advanceRate.toFixed(1)}% advance rate — above the ${baseline.toFixed(1)}% field baseline. Solid composition`
      );
    } else if (advanceRate < baseline - 1.5 && total >= 6) {
      insights.push(
        `${advanceRate.toFixed(1)}% is below the ${baseline.toFixed(1)}% baseline — higher-upside positions available`
      );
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
  // Apply roster caps before picking the best recommendation
  const processedRecs = postProcessRecommendations(result.recommendations, combo, currentRound);
  const bestRec = processedRecs[0];

  const playoffRate = bestRec?.projected_advance_rate ?? TRUE_BASELINES.playoffs;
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

  const result = getRecommendation(nextCombo, currentRound + 1);
  const projectedFinalRate = result.recommendations[0]?.projected_advance_rate ?? TRUE_BASELINES.playoffs;

  const qbMidRate = getPositionRoundRate("QB", 9).toFixed(1);
  const summaries: Record<string, string> = {
    QB: `Going QB next — the prime window is rounds 6-10 (peaks at ${qbMidRate}% in round 9).`,
    RB: `Going RB next adds floor stability. Strong depth frees you to pivot to WR/QB.`,
    WR: `WR-first continues the optimal best ball strategy. WR-heavy builds advance most in BBM IV.`,
    TE: `Securing TE now lets you stack WR/QB. Mid-rounds (3-8) are the best TE window.`,
  };

  res.json({
    nextPosition,
    projectedFinalAdvanceRate: projectedFinalRate,
    idealRestOfDraft,
    finalPositionCounts: finalCombo,
    summary: summaries[nextPosition] ?? `Taking ${nextPosition} next sets up your ideal draft path.`,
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

  const MIN_COUNTS: Record<Position, number> = { QB: 1, RB: 2, WR: 3, TE: 1 };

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

export default router;
