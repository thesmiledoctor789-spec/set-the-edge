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
  computePredictedAdvanceRate,
  getPositionOptionsForRound,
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

function buildPicksWithRounds(picks: Array<{ position: string; round?: number }>): Array<{ position: string; round: number }> {
  return picks
    .filter(p => typeof p.round === "number")
    .map(p => ({ position: p.position, round: p.round as number }));
}

router.post("/advance-rates", (req, res) => {
  const parsed = CalculateAdvanceRatesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body", details: parsed.error.errors });
    return;
  }

  const { picks, currentRound, totalRounds } = parsed.data;
  const combo = buildComboFromPicks(picks);
  const picksWithRounds = buildPicksWithRounds(picks as Array<{ position: string; round?: number }>);

  const advanceRate = computePredictedAdvanceRate(combo, picksWithRounds, currentRound);
  const recommendedPosition = getRecommendedPosition(combo, currentRound, totalRounds);
  const insights = generateInsights(combo, advanceRate, currentRound, totalRounds);

  const positionLabels: Record<Position, string> = {
    QB: "Quarterback",
    RB: "Running Back",
    WR: "Wide Receiver",
    TE: "Tight End",
  };

  const recommendation = `Take a ${positionLabels[recommendedPosition]} — your team composition suggests this position maximizes advance rate potential.`;

  const totalPicks = combo.QB + combo.RB + combo.WR + combo.TE;
  let confidence: "high" | "medium" | "low" = "medium";
  if (totalPicks >= 10) {
    confidence = "high";
  } else if (totalPicks <= 2) {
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
  const picksWithRounds = buildPicksWithRounds(picks as Array<{ position: string; round?: number }>);

  const currentRate = computePredictedAdvanceRate(combo, picksWithRounds, currentRound);
  const recommendedPosition = getRecommendedPosition(combo, currentRound, totalRounds);

  // Key fix: use round-specific BBM rates for each position option
  const positionRates = getPositionOptionsForRound(combo, currentRound);

  const positions: Position[] = ["QB", "RB", "WR", "TE"];

  const options = positions.map((pos) => {
    const { rate: projectedRate, roundSpecific } = positionRates[pos];
    const delta = Math.round((projectedRate - currentRate) * 10) / 10;

    let label: string;
    if (pos === recommendedPosition) {
      label = "Best";
    } else if (delta >= 2) {
      label = "Good";
    } else if (delta >= 0) {
      label = "Neutral";
    } else if (delta >= -5) {
      label = "Caution";
    } else {
      label = "Avoid";
    }

    const reasons = buildReasons(combo, currentRound, totalRounds);

    return {
      position: pos,
      advanceRateIfTaken: projectedRate,
      delta,
      label,
      reason: reasons[pos],
      roundSpecific,
    };
  });

  options.sort((a, b) => b.advanceRateIfTaken - a.advanceRateIfTaken);

  res.json({
    currentAdvanceRate: currentRate,
    options,
  });
});

function buildReasons(
  combo: PositionCombo,
  currentRound: number,
  totalRounds: number
): Record<Position, string> {
  const remaining = totalRounds - currentRound + 1;

  return {
    QB: combo.QB === 0 && currentRound >= 10
      ? "⚠ Must take QB soon — running out of rounds"
      : combo.QB === 0 && currentRound >= 7
      ? "QB rounds 6-10 yield 30.7% advance rate — prime window"
      : combo.QB === 0
      ? "Wait for rounds 6-10 to take QB — 30.7% advance rate in that range"
      : combo.QB === 1
      ? "2-QB builds show +5% advance rate — worth one more"
      : "3+ QB gives diminishing returns",

    RB: combo.RB === 0
      ? "RBs anchor your floor — take at least 2-3"
      : combo.RB <= 2
      ? "Round 2-3 RBs show 31-32% advance rate — best RB window"
      : combo.RB <= 4
      ? `${remaining} rounds left — RB depth is solid`
      : "Too many RBs limits WR ceiling; pivot now",

    WR: combo.WR === 0
      ? "WR is the backbone of best ball — go WR early"
      : combo.WR <= 3
      ? "WR-heavy builds outperform — keep stacking receivers"
      : combo.WR <= 6
      ? "Good WR room building — continue if value is there"
      : "Strong WR corps — now fill other spots",

    TE: combo.TE === 0 && remaining <= 5
      ? "⚠ Need TE to field a legal lineup — take one now"
      : combo.TE === 0
      ? "TE round 1 yields only 8.9% advance rate — wait"
      : combo.TE === 1
      ? "A 2nd TE for bye-week insurance is reasonable"
      : "3+ TEs is too many in a 20-round format",
  };
}

router.post("/draft-preview", (req, res) => {
  const parsed = GetDraftPreviewBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body", details: parsed.error.errors });
    return;
  }

  const { picks, currentRound, totalRounds, nextPosition } = parsed.data;
  const combo = buildComboFromPicks(picks);
  const picksWithRounds = buildPicksWithRounds(picks as Array<{ position: string; round?: number }>);

  const idealDraft = generateIdealRestOfDraft(combo, currentRound, totalRounds, nextPosition as Position);
  const finalCombo = projectFinalCombo(combo, currentRound, totalRounds, nextPosition);
  const projectedRate = findBestMatchingRate(finalCombo);

  const summaries: Record<string, string> = {
    QB: `Going QB next builds toward a 2-3 QB roster — historically strong in Underdog best ball. Rounds 6-10 yield a 30.7% advance rate for QB picks.`,
    RB: `Going RB next adds needed floor. Rounds 2-3 are the prime RB window (31-32% advance rate). Follow with WR-heavy picks to maximize upside.`,
    WR: `WR-first continues the optimal best ball strategy. High-volume WR builds advance most often in BBM historical data.`,
    TE: `Securing TE now lets you pivot fully to WR/QB for the rest of the draft. Rounds 3-9 are the best TE window (21-30% advance rate).`,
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
    seasons: BBM_META.seasons,
  });
});

export default router;
