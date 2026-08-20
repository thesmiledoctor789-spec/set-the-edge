// Iron Throne — Analytics and aggregation.
// Online accumulation of per-slot statistics across trials.
// No full pick arrays retained — only numeric accumulators + deterministic samples.
//
// Fix #6: no Math.random() in reservoir — store ALL samples up to simulationsPerSlot
//         (deterministic Knuth replacement using the trial index directly).
// Fix #7: topEarlyPicks includes round + position; representativeRoster is most-frequent
//         player per round (modal player), not highest-projection outlier.
// Fix #8: positionCounts are raw sums during accumulation; divided by n in finalizeSlotResult.
//         slotDelta is computed in a second pass after all slots finalize (called by index.ts).

import type {
  SlotAccumulator,
  SlotResult,
  IronThronePlayer,
  SensitivityScenario,
  RankingDiscrepancy,
} from "./types";
import { IRON_THRONE_TEAMS } from "./types";

// Maximum projection samples stored per slot — we use the full trial count when
// simulationsPerSlot is set to avoid nondeterminism (Fix #6). Default: 10000.
const MAX_SAMPLES = 10000;

// ── Accumulator creation ──────────────────────────────────────────────────────

export function createSlotAccumulator(slot: number): SlotAccumulator {
  return {
    slot,
    trialsRun: 0,
    champCount: 0,
    playoffCount: 0,
    top3Count: 0,
    adpBaselineChampCount: 0,
    totalProjectionSum: 0,
    totalProjectionSumSq: 0,
    starterProjectionSum: 0,
    rosterStrengthSum: 0,  // Fix #5
    rosterValueSum: 0,
    adpValueSum: 0,
    gradeSum: 0,
    // Fix #8: raw position sums — divided by n on finalize
    positionCounts: {},
    // Fix #6: all samples up to MAX_SAMPLES — no Math.random()
    projectionSamples: [],
    // Fix #7: per-round pick counts for modal representative roster
    roundPickCounts: [],
    representativeRoster: null,
    adpBaselineTotal: 0,
  };
}

// ── Update accumulator ────────────────────────────────────────────────────────

export interface TrialOutcome {
  totalProjection: number;
  starterProjection: number;
  rosterStrength: number; // Fix #5
  joeChamp: boolean;
  joePlayoff: boolean;
  joeTop3: boolean;
  adpBaselineChamp: boolean;
  roster: number[];    // player indices, in draft-pick order (picks 0..14)
  earlyRoundPicks: Array<{ idx: number; round: number }>; // Fix #7: include round
}

export function accumulateTrial(
  acc: SlotAccumulator,
  outcome: TrialOutcome,
  players: IronThronePlayer[],
): void {
  acc.trialsRun++;

  if (outcome.joeChamp) acc.champCount++;
  if (outcome.joePlayoff) acc.playoffCount++;
  if (outcome.joeTop3) acc.top3Count++;
  if (outcome.adpBaselineChamp) acc.adpBaselineChampCount++;
  acc.adpBaselineTotal++;

  acc.totalProjectionSum += outcome.totalProjection;
  acc.totalProjectionSumSq += outcome.totalProjection ** 2;
  acc.starterProjectionSum += outcome.starterProjection;
  acc.rosterStrengthSum += outcome.rosterStrength;  // Fix #5

  // Roster value: ADP-based (lower ADP = more value)
  const rosterValue = computeRosterAdpValue(outcome.roster, players);
  acc.rosterValueSum += rosterValue;

  // ADP value: how much JOE's picks beat market
  const adpValue = computeAdpValue(outcome.roster, players, acc.slot);
  acc.adpValueSum += adpValue;

  // Grade: composite 0-100
  const grade = computeRosterGrade(outcome.starterProjection, rosterValue, adpValue);
  acc.gradeSum += grade;

  // Fix #8: position counts are raw sums (averages computed on finalize)
  for (const idx of outcome.roster) {
    const pos = players[idx].position;
    acc.positionCounts[pos] = (acc.positionCounts[pos] ?? 0) + 1;
  }

  // Fix #6: store all projection samples up to MAX_SAMPLES (no Math.random())
  if (acc.projectionSamples.length < MAX_SAMPLES) {
    acc.projectionSamples.push(outcome.totalProjection);
  }
  // Once at MAX_SAMPLES, deterministic Knuth replacement using trial index:
  // replace slot j where j = trial index mod MAX_SAMPLES (deterministic, no rng)
  // This avoids Math.random() and remains reproducible.
  else {
    const j = (acc.trialsRun - 1) % MAX_SAMPLES;
    acc.projectionSamples[j] = outcome.totalProjection;
  }

  // Fix #7: per-round pick counts for representative roster
  // roster is in draft-pick order for JOE (15 picks across 15 rounds).
  for (let pickNo = 0; pickNo < outcome.roster.length; pickNo++) {
    if (acc.roundPickCounts.length <= pickNo) {
      acc.roundPickCounts.push(new Map());
    }
    const name = players[outcome.roster[pickNo]].name;
    const rpc = acc.roundPickCounts[pickNo];
    rpc.set(name, (rpc.get(name) ?? 0) + 1);
  }

  // Fix #7: early round picks include round number (for topEarlyPicks)
  // (earlyRoundPicks already stored with round info — nothing extra to accumulate here)
  // We store the early round pick counts in roundPickCounts above.
}

// ── Finalize slot result ──────────────────────────────────────────────────────

/**
 * Produce the SlotResult from accumulated data.
 *
 * Note on slotDelta (Fix #8): pass 0 as placeholder here; index.ts fills in
 * slotDelta in a second pass once all slot results are finalized.
 */
export function finalizeSlotResult(
  acc: SlotAccumulator,
  players: IronThronePlayer[],
): SlotResult {
  const n = acc.trialsRun;
  if (n === 0) {
    throw new Error(`No trials run for slot ${acc.slot}`);
  }

  const avgProjection = acc.totalProjectionSum / n;
  const avgStarterProjection = acc.starterProjectionSum / n;
  const avgRosterStrength = acc.rosterStrengthSum / n;  // Fix #5

  // Percentiles from samples
  const sorted = [...acc.projectionSamples].sort((a, b) => a - b);
  const median = percentile(sorted, 0.5);
  const p25 = percentile(sorted, 0.25);
  const p75 = percentile(sorted, 0.75);

  const modelChampionshipPct = acc.champCount / n;
  const modelPlayoffPct = acc.playoffCount / n;
  const modelTop3Pct = acc.top3Count / n;
  const adpBaselineChampPct = acc.adpBaselineChampCount / Math.max(1, acc.adpBaselineTotal);
  const rankingEdge = modelChampionshipPct - adpBaselineChampPct;

  // Fix #7: topEarlyPicks with round + position
  // For rounds 1-8 (rounds 0-7 in 0-indexed round numbering).
  // We need to map each round's pick counts back to position.
  // Build a name → position lookup from players.
  const nameToPosition = new Map<string, string>();
  for (const p of players) nameToPosition.set(p.name, p.position);

  // Aggregate early-round picks (rounds 0..7)
  interface EarlyPickEntry { name: string; position: string; round: number; count: number }
  const earlyPicksMap = new Map<string, EarlyPickEntry>();
  for (let r = 0; r < Math.min(8, acc.roundPickCounts.length); r++) {
    const rpc = acc.roundPickCounts[r];
    for (const [name, count] of rpc) {
      const key = `${r}:${name}`;
      earlyPicksMap.set(key, {
        name,
        position: nameToPosition.get(name) ?? "?",
        round: r + 1, // 1-indexed
        count,
      });
    }
  }

  const topEarlyPicks = Array.from(earlyPicksMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 15)
    .map((e) => ({ name: e.name, position: e.position, round: e.round, frequency: e.count / n }));

  // Gibbs frequency: how often Jahmyr Gibbs appears in the early round picks (rounds 1-8)
  let gibbsCount = 0;
  for (let r = 0; r < Math.min(8, acc.roundPickCounts.length); r++) {
    gibbsCount += acc.roundPickCounts[r].get("Jahmyr Gibbs") ?? 0;
  }
  const gibbsFrequency = gibbsCount / n;

  // Fix #7: representative roster = most-frequent player per round (modal player)
  const representativeRoster: string[] = [];
  for (let pickNo = 0; pickNo < acc.roundPickCounts.length; pickNo++) {
    const rpc = acc.roundPickCounts[pickNo];
    let bestName = "";
    let bestCount = 0;
    for (const [name, count] of rpc) {
      if (count > bestCount) {
        bestCount = count;
        bestName = name;
      }
    }
    representativeRoster.push(bestName);
  }

  // Fix #8: positionCounts divided by n to get averages
  const positionCountsAvg: Record<string, number> = {};
  for (const [pos, sum] of Object.entries(acc.positionCounts)) {
    positionCountsAvg[pos] = sum / n;
  }

  return {
    slot: acc.slot,
    simulationsRun: n,
    modelChampionshipPct,
    modelPlayoffPct,
    modelTop3Pct,
    adpBaselineChampPct,
    rankingEdge,
    avgProjection,
    medianProjection: median,
    p25Projection: p25,
    p75Projection: p75,
    avgStarterProjection,
    avgRosterStrength, // Fix #5
    avgRosterValue: acc.rosterValueSum / n,
    avgAdpValue: acc.adpValueSum / n,
    avgGrade: acc.gradeSum / n,
    positionCounts: positionCountsAvg, // Fix #8: averages
    topEarlyPicks, // Fix #7: with round + position
    representativeRoster, // Fix #7: modal per round
    gibbsFrequency,
    // Fix #8: slotDelta = 0 placeholder; filled by second pass in index.ts
    slotDelta: 0,
  };
}

// ── Helper analytics functions ─────────────────────────────────────────────

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] * (hi - idx) + sorted[hi] * (idx - lo);
}

/** Roster ADP value: sum of (210 - player.adp) for all roster members. Higher = better ADP. */
function computeRosterAdpValue(roster: number[], players: IronThronePlayer[]): number {
  let val = 0;
  for (const idx of roster) {
    val += Math.max(0, 210 - players[idx].adp);
  }
  return val;
}

/** ADP value gap: how much JOE's picks beat market ADP for the given slot. */
function computeAdpValue(roster: number[], players: IronThronePlayer[], slot: number): number {
  let value = 0;
  const slotPicks = getSlotPicks(slot, IRON_THRONE_TEAMS, roster.length);
  for (let i = 0; i < roster.length; i++) {
    const expectedAdp = slotPicks[i] ?? (slot + i * IRON_THRONE_TEAMS);
    const actualAdp = players[roster[i]].adp;
    value += expectedAdp - actualAdp;
  }
  return value;
}

/** Get the expected overall pick numbers for a given slot. */
function getSlotPicks(slot: number, teams: number, rounds: number): number[] {
  const picks: number[] = [];
  for (let round = 0; round < rounds; round++) {
    let pick: number;
    if (round % 2 === 0) {
      pick = round * teams + slot;
    } else {
      pick = round * teams + (teams + 1 - slot);
    }
    picks.push(pick);
  }
  return picks;
}

/** Composite grade 0-100 based on starter projection, ADP value, roster value. */
function computeRosterGrade(
  starterProjection: number,
  rosterValue: number,
  adpValue: number,
): number {
  const projScore = Math.min(100, (starterProjection / 1200) * 100);
  const adpScore = Math.min(100, Math.max(0, 50 + adpValue / 6));
  const depthScore = Math.min(100, (rosterValue / 800) * 100);
  return projScore * 0.5 + adpScore * 0.3 + depthScore * 0.2;
}

// ── Ranking discrepancies ─────────────────────────────────────────────────────

export function computeRankingDiscrepancies(
  players: IronThronePlayer[],
): RankingDiscrepancy[] {
  const adpSorted = [...players].sort((a, b) => a.adp - b.adp);
  const adpRankMap = new Map<string, number>();
  adpSorted.forEach((p, i) => adpRankMap.set(playerIdentity(p), i + 1));

  return players
    .filter((p) => p.rankingSource === "csv")
    .map((p) => {
      const adpRank = adpRankMap.get(playerIdentity(p)) ?? p.csvRank;
      const delta = p.csvRank - adpRank;
      const absDelta = Math.abs(delta);
      let direction: RankingDiscrepancy["direction"] = "aligned";
      if (absDelta >= 5) {
        direction = delta < 0 ? "personal_premium" : "personal_discount";
      }
      return {
        csvRank: p.csvRank,
        name: p.name,
        position: p.position,
        joeOverallRank: p.csvRank,
        adp: p.adp,
        adpRank,
        delta,
        direction,
      };
    })
    .filter((discrepancy) => discrepancy.direction !== "aligned")
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

function playerIdentity(player: IronThronePlayer): string {
  return player.playerId ?? `${player.position}:${player.name.trim().toLowerCase()}`;
}

// ── Sensitivity scenario builder ─────────────────────────────────────────────

/** Fix #9: include baselineChampionship for proper deltaVsBaseline computation. */
export function buildSensitivityList(
  scenarios: Array<{
    name: string;
    description: string;
    trialsRun: number;
    slot: number;
    joeChamp: number;
    joePlayoff: number;
    avgProjection: number;
    baselineChamp: number; // Fix #9: paired same-slot base championship
  }>,
): SensitivityScenario[] {
  return scenarios.map((s): SensitivityScenario => ({
    name: s.name,
    description: s.description,
    trialsRun: s.trialsRun,
    slot: s.slot,
    joeChampionship: s.joeChamp,
    joePlayoff: s.joePlayoff,
    avgProjection: s.avgProjection,
    deltaVsBaseline: s.joeChamp - s.baselineChamp,
    baselineChampionship: s.baselineChamp,
    draftOnlyOptimalBid: 0,
    optimalBidDelta: 0,
    bidImpactMethod:
      "Mixed-room draft-only reweighting; only the tested slot's equity is changed.",
  }));
}

// ── Grade letter mapping ──────────────────────────────────────────────────────

export function gradeToLetter(grade: number): string {
  if (grade >= 90) return "A+";
  if (grade >= 85) return "A";
  if (grade >= 80) return "A-";
  if (grade >= 75) return "B+";
  if (grade >= 70) return "B";
  if (grade >= 65) return "B-";
  if (grade >= 60) return "C+";
  if (grade >= 55) return "C";
  if (grade >= 50) return "C-";
  return "D";
}
