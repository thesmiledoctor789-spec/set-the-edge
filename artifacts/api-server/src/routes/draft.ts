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
 * Post-process recommendations to enforce roster caps and strategic rules.
 *
 * The raw lookup table uses round_by_round_rates which has selection bias —
 * e.g., QB in round 3 shows 20.5% because elite WR-first teams happen to take
 * QB in R3, not because taking QB in R3 causes that rate.
 *
 * Rules applied here:
 * 1. Hard cap: already at max → AVOID
 * 2. Soft cap: well-stocked → downgrade label
 * 3. Early QB suppression: round < 6, QB count = 0 → CAUTION
 *    (data is biased; real insight is to wait for rounds 6-10)
 * 4. Urgent QB bump: round >= 12, QB count = 0 → BEST override
 */
function postProcessRecommendations(
  recs: PositionRecommendation[],
  combo: PositionCounts,
  round = 1
): PositionRecommendation[] {
  const processed = recs.map(rec => {
    const pos = rec.position as Position;
    const count = combo[pos];

    // Hard cap
    if (count >= POSITION_HARD_CAPS[pos]) {
      return { ...rec, label: "AVOID" as RecommendationLabel };
    }

    // Soft cap: downgrade label
    if (count >= POSITION_SOFT_CAPS[pos]) {
      const downgrade: Record<RecommendationLabel, RecommendationLabel> = {
        BEST: "NEUTRAL",
        NEUTRAL: "CAUTION",
        CAUTION: "AVOID",
        AVOID: "AVOID",
      };
      return { ...rec, label: downgrade[rec.label] };
    }

    // Early QB suppression: the R3 QB rate is selection-biased upward.
    // Real advice is wait for rounds 6-10. Cap QB at CAUTION before round 6.
    if (pos === "QB" && combo.QB === 0 && round < 6) {
      const cap: RecommendationLabel = round <= 3 ? "AVOID" : "CAUTION";
      if (rec.label === "BEST" || rec.label === "NEUTRAL") {
        return { ...rec, label: cap };
      }
    }

    // Prime QB window (rounds 6-10, 0 QBs): don't let data noise label QB as AVOID.
    // Upgrade AVOID → CAUTION so it shows as a consideration, not a write-off.
    if (pos === "QB" && combo.QB === 0 && round >= 6 && round <= 10) {
      if (rec.label === "AVOID") return { ...rec, label: "CAUTION" as RecommendationLabel };
    }

    // Urgent QB: no QB yet and running very late
    if (pos === "QB" && combo.QB === 0 && round >= 12) {
      if (rec.label !== "BEST") return { ...rec, label: "BEST" as RecommendationLabel };
    }

    return rec;
  });

  // Re-sort so AVOID sinks to bottom (preserve relative order otherwise)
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
 * Generate contextual key insights based on current roster state and round.
 * Uses real v2.0 full-field data rates — not the old bbmRealData.json values.
 */
function buildInsights(
  combo: PositionCounts,
  advanceRate: number,
  round: number,
  totalRounds: number
): string[] {
  const insights: string[] = [];
  const total = combo.QB + combo.RB + combo.WR + combo.TE;
  const remaining = totalRounds - round + 1;

  // Real rates from the v2.0 677K-team dataset
  const wrR1  = getPositionRoundRate("WR", 1).toFixed(1);   // 17.6%
  const rbR1  = getPositionRoundRate("RB", 1).toFixed(1);   // 16.4%
  const teR1  = getPositionRoundRate("TE", 1).toFixed(1);   // 11.0%
  const qbR1  = getPositionRoundRate("QB", 1).toFixed(1);   // 6.3%
  // QB window: rounds 6-10 — find the best round
  const qbR9  = getPositionRoundRate("QB", 9).toFixed(1);   // ~19.8%
  const baseline = TRUE_BASELINES.playoffs; // 16.67%

  // ── Round 1 (empty roster) ────────────────────────────────────────────────
  if (round === 1 && total === 0) {
    insights.push(
      `BBM IV: WR round 1 = ${wrR1}% advance, RB = ${rbR1}%, TE = ${teR1}% — WR-first is historically the best opening`
    );
    insights.push(
      `Avoid QB round 1 (only ${qbR1}%) — target mid-round QBs in rounds 6-10 (up to ${qbR9}%)`
    );
    return insights;
  }

  // ── Rounds 2-4: early draft ───────────────────────────────────────────────
  if (round <= 4) {
    if (combo.WR >= combo.RB) {
      insights.push(`WR-heavy start is on track — BBM IV's highest-advance builds are WR-dominant`);
    } else {
      insights.push(`RB-heavy start — consider pivoting to WR soon (WR R1 = ${wrR1}% vs RB R1 = ${rbR1}%)`);
    }
    if (combo.QB === 0) {
      insights.push(`Avoid early QBs (R1: ${qbR1}%) — target rounds 6-10 where QB peaks at ${qbR9}%`);
    }
    return insights.slice(0, 3);
  }

  // ── QB timing insights (only when relevant) ───────────────────────────────
  if (combo.QB === 0 && round >= 5 && round <= 9) {
    insights.push(
      `No QB yet — rounds 6-10 is the prime QB window (peaks ${qbR9}% in round 9). Time to act`
    );
  } else if (combo.QB === 0 && round >= 10 && round <= 14) {
    insights.push(`⚠ No QB — take one now, the optimal window (rounds 6-10) has passed`);
  } else if (combo.QB === 1 && round >= 6 && round <= 14) {
    const nextQBWindow = Math.max(round, 6);
    insights.push(
      `1 QB — consider a 2nd before round ${Math.min(nextQBWindow + 3, 14)} before QBs are gone`
    );
  } else if (combo.QB >= 2) {
    insights.push(`${combo.QB}-QB build — strong depth matches highest-advance BBM IV compositions`);
  }

  // ── WR% advice (only early-mid draft, not irrelevant late) ────────────────
  const wrPct = total > 0 ? combo.WR / total : 0;
  if (wrPct < 0.35 && remaining > 5 && total >= 4 && round <= 12) {
    insights.push(`WR% is below 35% — BBM IV top advance builds are WR-dominant`);
  }

  // ── Heavy RB warning ─────────────────────────────────────────────────────
  if (combo.RB >= 6 && combo.WR < 5) {
    insights.push(`${combo.RB} RBs / ${combo.WR} WRs — WR volume outperforms heavy RB investment in BBM IV`);
  }

  // ── TE surplus ────────────────────────────────────────────────────────────
  if (combo.TE >= 3) {
    insights.push(`${combo.TE} TEs is diminishing returns — late TEs rarely outscore WRs in best ball`);
  }

  // ── Advance rate context (use 16.67% baseline, not 25%) ──────────────────
  if (advanceRate >= baseline + 1.5 && total >= 4) {
    insights.push(
      `${advanceRate.toFixed(1)}% advance rate — above the ${baseline.toFixed(1)}% field baseline. Strong composition`
    );
  } else if (advanceRate < baseline - 1.5 && total >= 6) {
    insights.push(
      `${advanceRate.toFixed(1)}% is below the ${baseline.toFixed(1)}% baseline — pivot to higher-upside positions`
    );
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

  const insights = buildInsights(combo, playoffRate, currentRound, totalRounds);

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

router.get("/historical-data", (_req, res) => {
  const compositions = getCompositions(100);
  const meta = getMeta();
  const allRoundRates = getAllRoundRates();
  const insights = getKeyInsights();

  res.json({
    data: compositions.map(c => ({
      qbCount: c.QB,
      rbCount: c.RB,
      wrCount: c.WR,
      teCount: c.TE,
      advanceRate: c.r1_advance_rate ?? c.r2_advance_rate ?? 0,
      sampleSize: c.r1_teams ?? c.r2_teams ?? 0,
      season: "BBM IV 2023 (Full Field)",
    })),
    lastUpdated: meta.generated_at?.split("T")[0] ?? new Date().toISOString().split("T")[0],
    source: meta.sources.join(" + "),
    description: `Full-field BBM IV 2023 data. ${(meta.r1_teams ?? 0).toLocaleString()} R1 teams, ${(meta.r2_teams ?? 0).toLocaleString()} R2 teams, ${(meta.r3_teams ?? 0).toLocaleString()} R3 teams.`,
    totalTeams: meta.r1_teams ?? meta.total_teams_analyzed,
    overallAdvanceRate: TRUE_BASELINES.playoffs,
    trueBaselines: TRUE_BASELINES,
    dataQuality: {
      datasetType: "Full field R1 data",
      teamsAnalyzed: meta.r1_teams ?? meta.total_teams_analyzed,
      r2Teams: meta.r2_teams,
      r3Teams: meta.r3_teams,
      note: `Real full-field advance rates from ${(meta.r1_teams ?? 0).toLocaleString()} BBM IV teams. R1 advance = top 2 per 12-team room (16.67%). Validated against RotoViz 16.7% baseline ✓`,
      rotoVizBaselines: {
        source: "RotoViz Underdog Best Ball Roster Construction Explorer",
        seasons: "BBM II-V (2021-2024)",
        playoffs: 16.7,
        semiFinals: 1.28,
        finals: 0.08,
      },
    },
    roundPositionRates: Object.fromEntries(
      Object.entries(allRoundRates).map(([round, rates]) => [
        round,
        Object.fromEntries(
          Object.entries(rates).map(([pos, rate]) => [
            pos,
            { teams: 0, advancing: 0, advanceRate: rate }
          ])
        )
      ])
    ),
    keyInsights: insights,
    seasons: {
      "BBM_IV_2023": { label: "BBM IV (2023) — Full Field" },
    },
  });
});

export default router;
