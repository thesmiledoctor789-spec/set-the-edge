import bbmDataRaw from "./bbmRealData.json" assert { type: "json" };
const bbmData = bbmDataRaw as unknown as BBMRealData;

// ─── Interfaces ─────────────────────────────────────────────────────────────

export interface HistoricalEntry {
  qbCount: number;
  rbCount: number;
  wrCount: number;
  teCount: number;
  advanceRate: number;
  sampleSize: number;
  season: string;
}

export interface PositionCombo {
  QB: number;
  RB: number;
  WR: number;
  TE: number;
}

export type Position = "QB" | "RB" | "WR" | "TE";

interface CompositionRate {
  QB: number;
  RB: number;
  WR: number;
  TE: number;
  teams: number;
  advancing: number;
  advanceRate: number;
}

interface PositionRateStat {
  teams: number;
  advancing: number;
  advanceRate: number | null;
}

interface RoundPositionRates {
  [round: string]: {
    QB: PositionRateStat;
    RB: PositionRateStat;
    WR: PositionRateStat;
    TE: PositionRateStat;
  };
}

interface SeasonStats {
  teams: number;
  advancing: number;
  advanceRate: number;
}

interface BBMRealData {
  source: string;
  description: string;
  generatedAt: string;
  totalTeams: number;
  advancingTeams: number;
  overallAdvanceRate: number;
  seasons: Record<string, SeasonStats>;
  firstPickAdvanceRates: Record<string, PositionRateStat>;
  earlyQBAdvanceRates: Record<string, { rounds: string; teams: number; advanceRate: number | null }>;
  roundPositionRates: RoundPositionRates;
  compositionRates: CompositionRate[];
}

// ─── BBM Metadata export ─────────────────────────────────────────────────────

export const BBM_META = {
  source: bbmData.source,
  description: bbmData.description,
  generatedAt: bbmData.generatedAt,
  totalTeams: bbmData.totalTeams,
  overallAdvanceRate: bbmData.overallAdvanceRate,
  seasons: bbmData.seasons,
};

export function getRoundPositionRates() {
  return bbmData.roundPositionRates;
}

// ─── Expose real data as HISTORICAL_DATA for the /historical-data endpoint ──

export const HISTORICAL_DATA: HistoricalEntry[] = bbmData.compositionRates.map(c => ({
  qbCount: c.QB,
  rbCount: c.RB,
  wrCount: c.WR,
  teCount: c.TE,
  advanceRate: c.advanceRate,
  sampleSize: c.teams,
  season: "2023",
}));

// ─── Core advance-rate lookup ─────────────────────────────────────────────────

/**
 * Returns the round-specific advance rate for a position in a given draft round.
 * This answers: "Of all teams that took [position] in round [round], what % advanced?"
 * Returns null when sample size is too small.
 */
export function getRoundPositionRate(round: number, position: Position): number | null {
  const rates = bbmData.roundPositionRates[String(round)];
  if (!rates) return null;
  const stat = rates[position] as { teams: number; advanceRate: number | null } | undefined;
  return stat?.advanceRate ?? null;
}

/**
 * For any given draft round and current team state, returns what advance rate
 * each position would yield if taken now.
 * 
 * Priority: round-specific BBM data > composition matching fallback.
 */
export function getPositionOptionsForRound(
  combo: PositionCombo,
  currentRound: number
): Record<Position, { rate: number; roundSpecific: boolean }> {
  const result = {} as Record<Position, { rate: number; roundSpecific: boolean }>;
  for (const pos of ["QB", "RB", "WR", "TE"] as Position[]) {
    const roundRate = getRoundPositionRate(currentRound, pos);
    if (roundRate !== null) {
      result[pos] = { rate: roundRate, roundSpecific: true };
    } else {
      // Fall back to composition matching
      const projectedCombo = { ...combo, [pos]: combo[pos] + 1 };
      result[pos] = { rate: findBestMatchingRate(projectedCombo), roundSpecific: false };
    }
  }
  return result;
}

/**
 * Computes the "current" predicted advance rate for a team.
 * 
 * For early picks (< 6 total), we blend the round-specific rates of past picks
 * with the baseline. For full rosters, uses composition matching.
 */
export function computePredictedAdvanceRate(
  combo: PositionCombo,
  picksWithRounds: Array<{ position: string; round: number }>,
  _currentRound: number
): number {
  const totalPicks = combo.QB + combo.RB + combo.WR + combo.TE;

  // No picks yet: return the overall baseline
  if (totalPicks === 0) return bbmData.overallAdvanceRate;

  // Gather round-specific signals from actual picks made
  const roundSignals: number[] = [];
  for (const pick of picksWithRounds) {
    const pos = pick.position as Position;
    if (!["QB", "RB", "WR", "TE"].includes(pos)) continue;
    const rate = getRoundPositionRate(pick.round, pos);
    if (rate !== null) roundSignals.push(rate);
  }

  const compositionRate = findBestMatchingRate(combo);

  // Early draft: weight round signals heavily
  // Late draft: weight composition matching heavily
  const compositionWeight = Math.min(1, totalPicks / 10);
  const roundSignalWeight = 1 - compositionWeight;

  if (roundSignals.length === 0) return Math.round(compositionRate * 10) / 10;

  const avgRoundSignal = roundSignals.reduce((a, b) => a + b, 0) / roundSignals.length;
  const blended = compositionWeight * compositionRate + roundSignalWeight * avgRoundSignal;

  return Math.round(blended * 10) / 10;
}

/**
 * Finds the best matching advance rate from composition data.
 * Uses weighted nearest-neighbor search.
 */
export function findBestMatchingRate(combo: PositionCombo): number {
  const rates = bbmData.compositionRates;
  if (rates.length === 0) return bbmData.overallAdvanceRate;

  const totalPicks = combo.QB + combo.RB + combo.WR + combo.TE;

  // Too early for composition matching: return baseline
  if (totalPicks < 5) return bbmData.overallAdvanceRate;

  const scored = rates.map(entry => {
    const diff =
      Math.abs(entry.QB - combo.QB) +
      Math.abs(entry.RB - combo.RB) +
      Math.abs(entry.WR - combo.WR) +
      Math.abs(entry.TE - combo.TE);
    return { rate: entry.advanceRate, diff, teams: entry.teams };
  });

  scored.sort((a, b) => a.diff - b.diff || b.teams - a.teams);

  // Weighted average of top 5 closest matches
  const top = scored.slice(0, 5);
  const totalWeight = top.reduce((s, t) => s + 1 / (t.diff + 0.5), 0);
  const weighted = top.reduce((s, t) => s + (1 / (t.diff + 0.5) / totalWeight) * t.rate, 0);

  return Math.round(weighted * 10) / 10;
}

// ─── Round-aware position recommendation ─────────────────────────────────────

/**
 * Returns the recommended position for the current pick based on:
 * 1. Real BBM IV round→position advance rates
 * 2. Team composition needs
 */
export function getRecommendedPosition(
  combo: PositionCombo,
  currentRound: number,
  totalRounds: number
): Position {
  const remaining = totalRounds - currentRound + 1;
  const roundRates = bbmData.roundPositionRates[String(currentRound)];

  // Hard rules: fill roster minimums before optimizing
  if (combo.QB === 0 && currentRound >= 9) return "QB";
  if (combo.QB === 0 && remaining < 12) return "QB";
  if (combo.TE === 0 && currentRound >= 11) return "TE";

  // If round-specific rates available, pick the best performing position
  // that also makes sense for the current team state
  if (roundRates) {
    const candidates: { pos: Position; rate: number }[] = [];

    const positions: Position[] = ["QB", "RB", "WR", "TE"];
    for (const pos of positions) {
      const stat = roundRates[pos];
      if (!stat || stat.advanceRate === null) continue;

      // Skip positions that are clearly oversupplied
      if (pos === "QB" && combo.QB >= 3) continue;
      if (pos === "TE" && combo.TE >= 3) continue;
      if (pos === "RB" && combo.RB >= 7) continue;
      if (pos === "WR" && combo.WR >= 9) continue;

      // Skip QB early if we already have 2
      if (pos === "QB" && combo.QB >= 2 && currentRound <= 8) continue;

      candidates.push({ pos, rate: stat.advanceRate });
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => b.rate - a.rate);
      return candidates[0].pos;
    }
  }

  // Fallback heuristics based on known BBM findings
  if (combo.QB < 2 && currentRound >= 6 && currentRound <= 10) return "QB";
  if (combo.WR < 5) return "WR";
  if (combo.RB < 3) return "RB";
  if (combo.QB < 2) return "QB";
  return "WR";
}

// ─── Insights generation ──────────────────────────────────────────────────────

export function generateInsights(
  combo: PositionCombo,
  advanceRate: number,
  round: number,
  totalRounds: number
): string[] {
  const insights: string[] = [];
  const remaining = totalRounds - round + 1;
  const total = combo.QB + combo.RB + combo.WR + combo.TE;
  const wrPct = total > 0 ? combo.WR / total : 0;

  const earlyRate = bbmData.earlyQBAdvanceRates.early?.advanceRate ?? 22.3;
  const midRate = bbmData.earlyQBAdvanceRates.mid?.advanceRate ?? 28.2;
  const lateRate = bbmData.earlyQBAdvanceRates.late?.advanceRate ?? 25.5;
  const rd1WRRate = bbmData.firstPickAdvanceRates.WR?.advanceRate ?? 26.3;
  const rd1RBRate = bbmData.firstPickAdvanceRates.RB?.advanceRate ?? 24.4;
  const rd1TERate = bbmData.firstPickAdvanceRates.TE?.advanceRate ?? 8.9;

  // Round 1: show key first-pick advice
  if (round === 1 && total === 0) {
    insights.push(
      `BBM IV: WR round 1 = ${rd1WRRate}% advance, RB = ${rd1RBRate}%, TE = ${rd1TERate}% — WR-first is historically the best opening`
    );
    insights.push(
      `Target mid-round QBs (rounds 6-10) — ${midRate}% advance vs ${earlyRate}% for rounds 1-5`
    );
    return insights;
  }

  // Early draft (rounds 1-3): quick guidance
  if (round <= 3) {
    if (combo.WR > combo.RB) {
      insights.push(`WR-heavy start is on track — BBM IV's highest-advance builds are WR-dominant`);
    } else if (combo.RB > combo.WR) {
      insights.push(`RB-heavy start — consider pivoting to WR soon (WR-first = ${rd1WRRate}% vs RB-first = ${rd1RBRate}%)`);
    }
    insights.push(
      `Avoid early QBs — rounds 6-10 QBs drive ${midRate}% advance rates vs ${earlyRate}% for rounds 1-5`
    );
  }

  // QB timing insight — based on real BBM IV data
  if (combo.QB === 0 && round >= 5) {
    insights.push(
      `No QB yet — round 6-10 is the sweet spot (${midRate}% advance). Avoid QB round 11+ (${lateRate}%)`
    );
  } else if (combo.QB === 0 && round >= 3) {
    insights.push(
      `Target your first QB in rounds 6-10 — BBM IV shows ${midRate}% advance vs ${earlyRate}% for early-round QBs`
    );
  } else if (combo.QB === 1 && round <= 10) {
    insights.push(
      `1 QB — consider a 2nd in rounds 6-10 (${midRate}%) before QBs run thin. Late-round QBs drop to ${lateRate}%`
    );
  } else if (combo.QB >= 2) {
    insights.push(`2+ QB build — strong depth matches the highest-advance compositions in real BBM IV data`);
  }

  // WR% advice
  if (wrPct < 0.35 && remaining > 5 && total >= 4) {
    insights.push("WR% is below 35% — BBM IV's top advance rates are dominated by WR-heavy roster builds");
  }

  // Heavy RB warning
  if (combo.RB >= 6 && combo.WR < 5) {
    insights.push(`RB-heavy build (${combo.RB} RBs, ${combo.WR} WRs) — BBM IV data shows WR volume outperforms heavy RB investment`);
  }

  // TE surplus
  if (combo.TE >= 3) {
    insights.push(`3+ TEs is costly — late-round TEs rarely outscore WRs or QBs in best ball formats`);
  }

  // Advance rate context
  if (advanceRate >= 29) {
    insights.push(
      `${advanceRate}% projected — above the ${bbmData.overallAdvanceRate}% BBM IV baseline. Composition is strong`
    );
  } else if (advanceRate < 21 && total >= 6) {
    insights.push(
      `${advanceRate}% is below the ${bbmData.overallAdvanceRate}% BBM IV average — pivot to higher-upside positions`
    );
  }

  return insights.slice(0, 3);
}

// ─── Draft preview helpers ────────────────────────────────────────────────────

export function projectFinalCombo(
  currentCombo: PositionCombo,
  currentRound: number,
  totalRounds: number,
  nextPosition: string
): PositionCombo {
  const projected = { ...currentCombo };
  const nextPos = nextPosition as keyof PositionCombo;
  if (nextPos in projected) projected[nextPos]++;

  const remaining = totalRounds - currentRound;

  // Fill toward the best-performing composition: QB2-3 RB5 WR7-8 TE2-3
  const qbTarget = 2;
  const rbTarget = 5;
  const teTarget = 2;

  const qbNeeded = Math.max(0, qbTarget - projected.QB);
  const rbNeeded = Math.max(0, rbTarget - projected.RB);
  const teNeeded = Math.max(0, teTarget - projected.TE);

  const qbFill = Math.min(qbNeeded, remaining);
  const rbFill = Math.min(rbNeeded, remaining - qbFill);
  const teFill = Math.min(teNeeded, remaining - qbFill - rbFill);
  const wrFill = remaining - qbFill - rbFill - teFill;

  projected.QB += qbFill;
  projected.RB += rbFill;
  projected.TE += teFill;
  projected.WR += wrFill;

  return projected;
}

export function generateIdealRestOfDraft(
  currentCombo: PositionCombo,
  currentRound: number,
  totalRounds: number,
  nextPosition: Position
): Array<{ round: number; position: Position; reason: string }> {
  const picks: Array<{ round: number; position: Position; reason: string }> = [];
  const projected = { ...currentCombo };

  projected[nextPosition]++;
  picks.push({ round: currentRound, position: nextPosition, reason: getPositionReason(nextPosition, projected) });

  for (let r = currentRound + 1; r <= totalRounds; r++) {
    const pos = getRecommendedPosition(projected, r, totalRounds);
    projected[pos]++;
    picks.push({ round: r, position: pos, reason: getPositionReason(pos, projected) });
  }

  return picks;
}

function getPositionReason(pos: Position, combo: PositionCombo): string {
  const round1WR = bbmData.firstPickAdvanceRates.WR?.advanceRate ?? 26.3;
  const round1RB = bbmData.firstPickAdvanceRates.RB?.advanceRate ?? 24.4;
  const midQBRate = bbmData.earlyQBAdvanceRates.mid?.advanceRate ?? 28.2;

  const reasons: Record<Position, string[]> = {
    QB: [
      `QB${combo.QB} — rounds 6-10 QBs drive ${midQBRate}% advance rates in BBM IV`,
      "2-QB build aligns with highest-advance compositions in real BBM data",
      "3-QB builds provide weekly upside via the best scorer rule",
    ],
    RB: [
      `RB${combo.RB} — RB floor anchors lineup consistency`,
      "Adding RB depth hedges against injury variance in a long season",
      "Balanced roster — RB helps stabilize weekly scores",
    ],
    WR: [
      `WR${combo.WR} — WR-first in R1 yields ${round1WR}% vs RB-first ${round1RB}% in BBM IV`,
      "WR volume drives best ball advance rates — stack wide receivers",
      "WR-heavy builds dominate in BBM IV's top advance-rate compositions",
    ],
    TE: [
      `TE${combo.TE} — securing legal lineup spot`,
      "Bye week TE insurance — 2 TEs is typical for top BBM teams",
      "Elite TE can be a massive weekly scoring advantage",
    ],
  };

  const list = reasons[pos];
  return list[Math.min(combo[pos] - 1, list.length - 1)];
}
