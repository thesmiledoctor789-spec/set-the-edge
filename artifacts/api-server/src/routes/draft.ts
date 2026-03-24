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
  TRUE_BASELINES,
  type PositionCounts,
  type RecommendationLabel,
} from "../lib/bbmLookup.js";
import { generateInsights } from "../lib/draftData.js";

const router: IRouter = Router();

type Position = "QB" | "RB" | "WR" | "TE";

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

function buildReason(pos: Position, combo: PositionCounts, currentRound: number, totalRounds: number): string {
  const remaining = totalRounds - currentRound + 1;
  const insights = getKeyInsights();

  const reasons: Record<Position, string> = {
    QB: combo.QB === 0 && currentRound >= 10
      ? "⚠ Must take QB soon — running out of rounds"
      : combo.QB === 0 && currentRound >= 6
      ? `QB rounds 6-10 yield ${insights.qb_mid_rounds_advance}% advance rate — prime window now`
      : combo.QB === 0
      ? `Wait for rounds 6-10 for QB — ${insights.qb_mid_rounds_advance}% vs ${insights.qb_early_rounds_advance}% early`
      : combo.QB === 1
      ? "2-QB builds add +3-5% advance rate vs single QB"
      : "3+ QB gives diminishing returns",

    RB: combo.RB === 0
      ? "Floor anchor — take at least 2-3 RBs early"
      : combo.RB <= 2
      ? "Rounds 2-3 RB yield 31-32% — best RB window"
      : combo.RB <= 4
      ? `${remaining} rounds left — RB depth building well`
      : "Sufficient RB depth — pivot to WR/QB ceiling",

    WR: combo.WR === 0
      ? `WR-first at ${insights.wr_r1_advance}% advance rate — backbone of best ball`
      : combo.WR <= 3
      ? "WR-heavy builds advance most — keep stacking"
      : combo.WR <= 6
      ? "Strong WR room — continue if value available"
      : "Elite WR corps — fill remaining needs now",

    TE: combo.TE === 0 && remaining <= 5
      ? "⚠ Must take TE to field a legal lineup"
      : combo.TE === 0
      ? `TE round 1 only ${insights.te_r1_advance}% — wait for rounds 3-8`
      : combo.TE === 1
      ? "2nd TE for bye-week depth is reasonable"
      : "3+ TEs is diminishing returns in best ball",
  };

  return reasons[pos] ?? "";
}

router.post("/advance-rates", (req, res) => {
  const parsed = CalculateAdvanceRatesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body", details: parsed.error.errors });
    return;
  }

  const { picks, currentRound, totalRounds } = parsed.data;
  const combo = buildComboFromPicks(picks);

  // Primary: use roster-state lookup for trajectory-based advance rate
  const result = getRecommendation(combo, currentRound);
  const bestRec = result.recommendations[0];

  // R3-calibrated value from the lookup (baseline 25%)
  const r3Rate = bestRec?.projected_advance_rate ?? TRUE_BASELINES.r3Baseline;
  // Scale to Playoff-level estimate (true baseline 16.7%)
  const playoffRate = parseFloat((r3Rate * TRUE_BASELINES.r3ToPlayoffScale).toFixed(1));
  const recommendedPosition = (bestRec?.position ?? "WR") as Position;

  const insights = generateInsights(combo, r3Rate, currentRound, totalRounds);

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

  res.json({
    predictedAdvanceRate: playoffRate,
    r3AdvanceRate: r3Rate,
    currentPositionCounts: combo,
    recommendation,
    recommendedPosition,
    confidence,
    insights,
    trueBaselines: TRUE_BASELINES,
    dataQuality: {
      note: "Estimates scaled from R3 semifinalist data (15,680 teams). Full BBM field ~2M teams not yet loaded.",
      teamsAnalyzed: 15680,
      seasonsIncluded: ["BBM II (2021)", "BBM III (2022)", "BBM IV (2023)", "BBM V (2024)"],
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

  // Use roster-state lookup for pre-computed recommendations
  const result = getRecommendation(combo, currentRound);

  // Scale R3-calibrated values to Playoff-level estimates (true baseline 16.7%)
  const scale = TRUE_BASELINES.r3ToPlayoffScale;
  const totalPicks = combo.QB + combo.RB + combo.WR + combo.TE;
  const currentAdvanceRate = totalPicks === 0
    ? TRUE_BASELINES.playoffs
    : parseFloat(((result.recommendations[0]?.projected_advance_rate ?? TRUE_BASELINES.r3Baseline) * scale).toFixed(1));

  const options = result.recommendations.map(rec => {
    const playoffAR = parseFloat((rec.projected_advance_rate * scale).toFixed(1));
    const playoffDelta = parseFloat((rec.delta_vs_baseline * scale).toFixed(1));
    return {
      position: rec.position,
      advanceRateIfTaken: playoffAR,
      r3RateIfTaken: rec.projected_advance_rate,
      delta: playoffDelta,
      label: labelToUiCase(rec.label),
      reason: buildReason(rec.position as Position, combo, currentRound, totalRounds),
      roundSpecific: true,
      bestComp: rec.best_comp_match,
      bestCompAR: rec.best_comp_ar ? parseFloat((rec.best_comp_ar * scale).toFixed(1)) : null,
    };
  });

  res.json({
    currentAdvanceRate,
    options,
    trueBaselines: TRUE_BASELINES,
    dataQuality: {
      note: "Rates scaled from R3 semifinalist data. Full BBM field ~2M teams not yet integrated.",
      teamsAnalyzed: 15680,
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

  // Simulate taking nextPosition now (this is the pick being previewed)
  const nextCombo: PositionCounts = {
    ...combo,
    [nextPosition]: (combo[nextPosition as keyof PositionCounts] ?? 0) + 1,
  };

  const idealRestOfDraft = buildRollingPreview(nextCombo, currentRound + 1, totalRounds);

  // Final composition = next pick + rest of draft
  const finalCombo: PositionCounts = { ...nextCombo };
  for (const pick of idealRestOfDraft) {
    const pos = pick.position as keyof PositionCounts;
    if (pos in finalCombo) finalCombo[pos]++;
  }

  // Use the lookup's projected rate for the state after nextPosition
  const result = getRecommendation(nextCombo, currentRound + 1);
  const projectedFinalRate = result.recommendations[0]?.projected_advance_rate ?? 25;

  const summaries: Record<string, string> = {
    QB: `Going QB next — rounds 6-10 yield ${getKeyInsights().qb_mid_rounds_advance}% advance rate (prime QB window).`,
    RB: `Going RB next adds floor. Rounds 2-3 are the peak RB window (31-32% AR). Following with WR maximizes ceiling.`,
    WR: `WR-first continues the optimal best ball strategy. High-volume WR builds advance most in BBM history.`,
    TE: `Securing TE now frees you to stack WR/QB. Rounds 3-8 are the best TE window (21-30% AR).`,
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
 * Rolling preview: for each upcoming round, query the current roster state's lookup
 * to get position signals, then pick the best position that satisfies roster caps.
 * This prevents unrealistic plans (10 QBs) while still using real BBM signal data.
 */
function buildRollingPreview(
  startCombo: PositionCounts,
  startRound: number,
  totalRounds: number
): Array<{ round: number; position: Position; reason: string }> {
  const result: Array<{ round: number; position: Position; reason: string }> = [];
  const tempCombo: PositionCounts = { ...startCombo };

  // Position caps for a standard 20-round best ball draft
  const MAX_COUNTS: Record<Position, number> = { QB: 3, RB: 8, WR: 10, TE: 3 };
  // Positions that MUST be filled before draft ends
  const MIN_COUNTS: Record<Position, number> = { QB: 1, RB: 2, WR: 3, TE: 1 };

  for (let r = startRound; r <= totalRounds; r++) {
    const roundsLeft = totalRounds - r + 1;

    // Check must-fill urgency — positions we NEED that can't wait
    const urgentPos = (["QB", "RB", "WR", "TE"] as Position[]).find(
      pos => tempCombo[pos] < MIN_COUNTS[pos] && roundsLeft <= (MIN_COUNTS[pos] - tempCombo[pos])
    );

    if (urgentPos) {
      tempCombo[urgentPos]++;
      result.push({ round: r, position: urgentPos, reason: buildReason(urgentPos, tempCombo, r, totalRounds) });
      continue;
    }

    // Use the lookup's preview for the current roster state to get per-round signals
    const lookup = getRecommendation(tempCombo, r);
    // Find the round's signal data from the lookup preview
    const previewRound = lookup.preview.find(p => p.round === r);

    // Build candidates: recommended + alternatives from preview, or round signals
    let candidates: Array<{ position: Position; ar: number }> = [];

    if (previewRound) {
      candidates = [
        { position: previewRound.recommended_position as Position, ar: previewRound.projected_ar },
        ...(previewRound.alternatives ?? []).map(a => ({ position: a.position as Position, ar: a.ar })),
      ];
    } else {
      // Fallback: use the lookup's recommendation order
      candidates = lookup.recommendations.map(rec => ({
        position: rec.position as Position,
        ar: rec.projected_advance_rate,
      }));
    }

    // Pick the best valid candidate (respecting caps)
    let chosen: Position = "WR";
    for (const c of candidates) {
      if (tempCombo[c.position] < MAX_COUNTS[c.position]) {
        // Extra constraint: avoid early-draft TE if we don't yet have WR/RB minimums
        if (c.position === "QB" && tempCombo.QB >= 1 && r < 6) continue;
        if (c.position === "TE" && tempCombo.TE >= 1 && (tempCombo.WR < 3 || tempCombo.RB < 2) && r <= 10) continue;
        chosen = c.position;
        break;
      }
    }

    // Final fallback: pick any under-cap position
    if (tempCombo[chosen] >= MAX_COUNTS[chosen]) {
      for (const pos of ["WR", "RB", "QB", "TE"] as Position[]) {
        if (tempCombo[pos] < MAX_COUNTS[pos]) { chosen = pos; break; }
      }
    }

    tempCombo[chosen]++;
    result.push({ round: r, position: chosen, reason: buildReason(chosen, tempCombo, r, totalRounds) });
  }

  return result;
}

router.get("/historical-data", (_req, res) => {
  const compositions = getCompositions(100);
  const meta = getMeta();
  const allRoundRates = getAllRoundRates();
  const insights = getKeyInsights();
  const scale = TRUE_BASELINES.r3ToPlayoffScale;

  res.json({
    data: compositions.map(c => ({
      qbCount: c.QB,
      rbCount: c.RB,
      wrCount: c.WR,
      teCount: c.TE,
      // Scaled to Playoff-level estimate; r3Rate is the raw R3-calibrated value
      advanceRate: parseFloat((c.advance_rate * scale).toFixed(1)),
      r3AdvanceRate: c.advance_rate,
      sampleSize: c.sample_size,
      season: "BBM II-V (R3 only)",
    })),
    lastUpdated: new Date().toISOString().split("T")[0],
    source: meta.sources.join(" + "),
    description: "R3 semifinalist data only. Full BBM field (~2M teams) not yet integrated.",
    totalTeams: meta.total_teams_analyzed,
    // True field-wide baseline — NOT from our R3 data
    overallAdvanceRate: TRUE_BASELINES.playoffs,
    trueBaselines: TRUE_BASELINES,
    dataQuality: {
      datasetType: "R3 semifinalists only",
      teamsAnalyzed: 15680,
      fullFieldTeams: "~2,000,000",
      note: "Values scaled from R3 data (25% baseline) to Playoff-level estimates (16.7% baseline). Rankings are directionally correct; absolute values are estimates pending full dataset integration.",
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
      "BBM_II_2021": { label: "BBM II (2021)" },
      "BBM_III_2022": { label: "BBM III (2022)" },
      "BBM_IV_2023": { label: "BBM IV (2023)" },
      "BBM_V_2024": { label: "BBM V (2024)" },
    },
  });
});

export default router;
