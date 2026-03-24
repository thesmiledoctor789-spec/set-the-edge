import { Router, type IRouter } from "express";
import {
  CalculateAdvanceRatesBody,
  GetPositionOptionsBody,
  GetDraftPreviewBody,
} from "@workspace/api-zod";
import {
  HISTORICAL_DATA,
  BBM_META,
  findBestMatchingRate,
  getRecommendedPosition,
  generateInsights,
  generateIdealRestOfDraft,
  projectFinalCombo,
  getRoundPositionRates,
  type Position,
  type PositionCombo,
} from "../lib/draftData.js";

const router: IRouter = Router();

function buildComboFromPicks(picks: Array<{ position: string }>): PositionCombo {
  const combo: PositionCombo = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const pick of picks) {
    const pos = pick.position as keyof PositionCombo;
    if (pos in combo) combo[pos]++;
  }
  return combo;
}

router.post("/advance-rates", (req, res) => {
  const parsed = CalculateAdvanceRatesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body", details: parsed.error.errors });
    return;
  }

  const { picks, currentRound, totalRounds, draftPosition, totalTeams } = parsed.data;
  const combo = buildComboFromPicks(picks);
  const advanceRate = findBestMatchingRate(combo);
  const recommendedPosition = getRecommendedPosition(combo, currentRound, totalRounds);
  const insights = generateInsights(combo, advanceRate, currentRound, totalRounds);

  const positionLabels: Record<Position, string> = {
    QB: "Quarterback",
    RB: "Running Back",
    WR: "Wide Receiver",
    TE: "Tight End",
  };

  const recommendation = `Take a ${positionLabels[recommendedPosition]} — your team composition suggests this position maximizes advance rate potential.`;

  let confidence: "high" | "medium" | "low" = "medium";
  if (combo.QB + combo.RB + combo.WR + combo.TE >= 8) {
    confidence = "high";
  } else if (currentRound <= 3) {
    confidence = "low";
  }

  res.json({
    predictedAdvanceRate: advanceRate,
    currentPositionCounts: combo,
    recommendation,
    recommendedPosition,
    confidence,
    insights,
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
  const currentRate = findBestMatchingRate(combo);

  const positions: Position[] = ["QB", "RB", "WR", "TE"];
  const recommendedPosition = getRecommendedPosition(combo, currentRound, totalRounds);

  const options = positions.map((pos) => {
    const projectedCombo = { ...combo, [pos]: combo[pos] + 1 };
    const projectedRate = findBestMatchingRate(projectedCombo);
    const delta = Math.round((projectedRate - currentRate) * 10) / 10;

    let label: string;
    if (pos === recommendedPosition) {
      label = "Best";
    } else if (delta >= 2) {
      label = "Good";
    } else if (delta >= -1) {
      label = "Neutral";
    } else {
      label = "Avoid";
    }

    const reasons: Record<Position, string> = {
      QB: combo.QB === 0
        ? "Need QB depth to compete"
        : combo.QB === 1
        ? "2-QB builds have 3-5% higher advance rates"
        : "3+ QB is diminishing returns unless elite",
      RB: combo.RB <= 2
        ? "Floor anchor — needs at least 2-3 RBs"
        : combo.RB <= 4
        ? "Solid RB depth already — upside is limited"
        : "Too many RBs drags down ceiling",
      WR: combo.WR <= 3
        ? "WR is the most valuable position in best ball"
        : combo.WR <= 6
        ? "WR-heavy builds outperform historically"
        : "Strong WR room — can target other needs",
      TE: combo.TE === 0
        ? "Need at least 1 TE to field legal lineup"
        : combo.TE === 1
        ? "Bye week insurance TE can be valuable"
        : "3 TEs is generally too many in 20-round drafts",
    };

    return {
      position: pos,
      advanceRateIfTaken: projectedRate,
      delta,
      label,
      reason: reasons[pos],
    };
  });

  options.sort((a, b) => b.advanceRateIfTaken - a.advanceRateIfTaken);

  res.json({
    currentAdvanceRate: currentRate,
    options,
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

  const idealDraft = generateIdealRestOfDraft(combo, currentRound, totalRounds, nextPosition as Position);
  const finalCombo = projectFinalCombo(combo, currentRound, totalRounds, nextPosition);
  const projectedRate = findBestMatchingRate(finalCombo);

  const summaries: Record<string, string> = {
    QB: `Going QB next builds toward a 2-3 QB roster — historically strong in Underdog best ball.`,
    RB: `Going RB next adds needed floor. Following with WR-heavy picks maximizes upside.`,
    WR: `WR-first continues the optimal best ball strategy. High-volume WR builds advance most often.`,
    TE: `Securing TE now lets you pivot fully to WR/QB for the rest of the draft.`,
  };

  res.json({
    nextPosition,
    projectedFinalAdvanceRate: projectedRate,
    idealRestOfDraft: idealDraft,
    finalPositionCounts: finalCombo,
    summary: summaries[nextPosition] ?? `Taking ${nextPosition} next sets up your ideal draft path.`,
  });
});

router.get("/historical-data", (_req, res) => {
  res.json({
    data: HISTORICAL_DATA,
    lastUpdated: BBM_META.generatedAt.split("T")[0],
    source: BBM_META.source,
    description: BBM_META.description,
    totalTeams: BBM_META.totalTeams,
    overallAdvanceRate: BBM_META.overallAdvanceRate,
    roundPositionRates: getRoundPositionRates(),
  });
});

export default router;
