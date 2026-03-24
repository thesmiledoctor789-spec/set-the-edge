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

  // Get real round rates for context
  const qbMidRate    = getPositionRoundRate("QB", 8).toFixed(1);
  const qbEarlyRate  = getPositionRoundRate("QB", 2).toFixed(1);
  const wrR1Rate     = getPositionRoundRate("WR", 1).toFixed(1);
  const teEarlyRate  = getPositionRoundRate("TE", 1).toFixed(1);
  const teMidRate    = getPositionRoundRate("TE", 5).toFixed(1);

  const reasons: Record<Position, string> = {
    QB: combo.QB === 0 && currentRound >= 10
      ? "⚠ Must take QB soon — running out of rounds"
      : combo.QB === 0 && currentRound >= 6
      ? `QB rounds 6-10 yield ~${qbMidRate}% advance rate — prime window now`
      : combo.QB === 0
      ? `Wait for rounds 6-10 for QB — ${qbMidRate}% vs ${qbEarlyRate}% early`
      : combo.QB === 1
      ? "2-QB builds add +3-5% advance rate vs single QB"
      : "3+ QB gives diminishing returns",

    RB: combo.RB === 0
      ? "Floor anchor — take at least 2-3 RBs early"
      : combo.RB <= 2
      ? "Rounds 2-3 RB remain a strong window — build early depth"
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

    TE: combo.TE === 0 && remaining <= 5
      ? "⚠ Must take TE to field a legal lineup"
      : combo.TE === 0
      ? `TE round 1 only ${teEarlyRate}% — wait for rounds 3-8 (${teMidRate}%)`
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

  // Primary: use roster-state lookup
  const result = getRecommendation(combo, currentRound);
  const bestRec = result.recommendations[0];

  // projected_advance_rate is already in Playoffs % scale (16.7% baseline)
  const playoffRate = bestRec?.projected_advance_rate ?? TRUE_BASELINES.playoffs;
  const recommendedPosition = (bestRec?.position ?? "WR") as Position;

  const insights = generateInsights(combo, playoffRate, currentRound, totalRounds);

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

  const totalPicks = combo.QB + combo.RB + combo.WR + combo.TE;
  // projected_advance_rate is already in Playoffs % scale
  const currentAdvanceRate = totalPicks === 0
    ? TRUE_BASELINES.playoffs
    : result.recommendations[0]?.projected_advance_rate ?? TRUE_BASELINES.playoffs;

  const options = result.recommendations.map(rec => ({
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

  // Simulate taking nextPosition now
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

  // Use lookup for projected rate after nextPosition
  const result = getRecommendation(nextCombo, currentRound + 1);
  const projectedFinalRate = result.recommendations[0]?.projected_advance_rate ?? TRUE_BASELINES.playoffs;

  // Build round-specific summaries using real data
  const qbMidRate = getPositionRoundRate("QB", 8).toFixed(1);
  const summaries: Record<string, string> = {
    QB: `Going QB next — rounds 6-10 yield ~${qbMidRate}% advance rate vs ${getPositionRoundRate("QB", 2).toFixed(1)}% early.`,
    RB: `Going RB next adds floor. Strong early rounds for RB depth. Following with WR maximizes ceiling.`,
    WR: `WR-first continues the optimal best ball strategy. WR-heavy builds advance most in BBM IV history.`,
    TE: `Securing TE now frees you to stack WR/QB. Mid-rounds (3-8) are the best TE window.`,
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
 */
function buildRollingPreview(
  startCombo: PositionCounts,
  startRound: number,
  totalRounds: number
): Array<{ round: number; position: Position; reason: string }> {
  const result: Array<{ round: number; position: Position; reason: string }> = [];
  const tempCombo: PositionCounts = { ...startCombo };

  const MAX_COUNTS: Record<Position, number> = { QB: 3, RB: 8, WR: 10, TE: 3 };
  const MIN_COUNTS: Record<Position, number> = { QB: 1, RB: 2, WR: 3, TE: 1 };

  for (let r = startRound; r <= totalRounds; r++) {
    const roundsLeft = totalRounds - r + 1;

    // Check must-fill urgency
    const urgentPos = (["QB", "RB", "WR", "TE"] as Position[]).find(
      pos => tempCombo[pos] < MIN_COUNTS[pos] && roundsLeft <= (MIN_COUNTS[pos] - tempCombo[pos])
    );

    if (urgentPos) {
      tempCombo[urgentPos]++;
      result.push({ round: r, position: urgentPos, reason: buildReason(urgentPos, tempCombo, r, totalRounds) });
      continue;
    }

    // Use the lookup's preview for the current roster state
    const lookup = getRecommendation(tempCombo, r);
    const previewRound = lookup.preview.find(p => p.round === r);

    let candidates: Array<{ position: Position; ar: number }> = [];

    if (previewRound) {
      candidates = [
        { position: previewRound.recommended_position as Position, ar: previewRound.projected_ar },
        ...(previewRound.alternatives ?? []).map(a => ({ position: a.position as Position, ar: a.ar })),
      ];
    } else {
      candidates = lookup.recommendations.map(rec => ({
        position: rec.position as Position,
        ar: rec.projected_advance_rate,
      }));
    }

    // Pick the best valid candidate (respecting caps)
    let chosen: Position = "WR";
    for (const c of candidates) {
      if (tempCombo[c.position] < MAX_COUNTS[c.position]) {
        if (c.position === "QB" && tempCombo.QB >= 1 && r < 6) continue;
        if (c.position === "TE" && tempCombo.TE >= 1 && (tempCombo.WR < 3 || tempCombo.RB < 2) && r <= 10) continue;
        chosen = c.position;
        break;
      }
    }

    // Final fallback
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

  res.json({
    data: compositions.map(c => ({
      qbCount: c.QB,
      rbCount: c.RB,
      wrCount: c.WR,
      teCount: c.TE,
      // R1 advance rate is the real full-field Playoffs advance rate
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
