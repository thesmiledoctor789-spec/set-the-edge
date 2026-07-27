import { StudyResult } from "./simulationAnalyticsService";

/**
 * PositionAnalyticsService — position timing and round-distribution
 * analytics, plus average roster construction checkpoints.
 */

export const POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type Position = (typeof POSITIONS)[number];

export interface PositionAnalytics {
  avgQb1Pick: number | null;
  avgTe1Pick: number | null;
  avgRbsByRound3: number;
  avgWrsByRound3: number;
  avgQbsByRound6: number;
  avgTesByRound6: number;
  /** distributionByRound[r-1][pos] = average players of pos drafted in round r (per sim, league-wide). */
  distributionByRound: Array<Record<Position, number>>;
}

export function buildPositionAnalytics(study: StudyResult): PositionAnalytics {
  const { records, simulations, totalRounds } = study;

  const firstQbBySim = new Map<number, number>();
  const firstTeBySim = new Map<number, number>();
  let rbBy3 = 0;
  let wrBy3 = 0;
  let qbBy6 = 0;
  let teBy6 = 0;
  const dist: Array<Record<Position, number>> = Array.from(
    { length: totalRounds },
    () => ({ QB: 0, RB: 0, WR: 0, TE: 0 }),
  );

  for (const rec of records) {
    const pos = rec.position as Position;
    if (rec.round >= 1 && rec.round <= totalRounds && POSITIONS.includes(pos)) {
      dist[rec.round - 1][pos] += 1;
    }
    if (pos === "QB") {
      const prev = firstQbBySim.get(rec.sim);
      if (prev === undefined || rec.overallPick < prev)
        firstQbBySim.set(rec.sim, rec.overallPick);
      if (rec.round <= 6) qbBy6++;
    } else if (pos === "TE") {
      const prev = firstTeBySim.get(rec.sim);
      if (prev === undefined || rec.overallPick < prev)
        firstTeBySim.set(rec.sim, rec.overallPick);
      if (rec.round <= 6) teBy6++;
    } else if (pos === "RB" && rec.round <= 3) {
      rbBy3++;
    } else if (pos === "WR" && rec.round <= 3) {
      wrBy3++;
    }
  }

  const mean = (values: number[]): number | null =>
    values.length === 0
      ? null
      : values.reduce((s, v) => s + v, 0) / values.length;

  for (const roundDist of dist) {
    for (const pos of POSITIONS) roundDist[pos] /= simulations;
  }

  return {
    avgQb1Pick: mean([...firstQbBySim.values()]),
    avgTe1Pick: mean([...firstTeBySim.values()]),
    avgRbsByRound3: rbBy3 / simulations,
    avgWrsByRound3: wrBy3 / simulations,
    avgQbsByRound6: qbBy6 / simulations,
    avgTesByRound6: teBy6 / simulations,
    distributionByRound: dist,
  };
}

export interface RosterCheckpoint {
  label: string;
  throughRound: number;
  avg: Record<Position, number> & { FLEX: number; Bench: number };
}

/**
 * Average roster construction per team at checkpoints (after rounds 5, 8,
 * 12, and final). FLEX = players beyond dedicated starting slots that fit
 * flex/superflex capacity; Bench = the remainder.
 */
export function buildRosterConstruction(study: StudyResult): RosterCheckpoint[] {
  const { records, simulations, league, totalRounds } = study;
  const checkpointRounds = [5, 8, 12, totalRounds]
    .filter((r, i, arr) => r <= totalRounds && arr.indexOf(r) === i)
    .sort((a, b) => a - b);

  const teamsPerSim = league.size;
  const totalTeams = simulations * teamsPerSim;

  return checkpointRounds.map((throughRound) => {
    // counts[simIndex * teamsPerSim + teamIndex][pos]
    const counts = new Map<number, Record<Position, number>>();
    for (const rec of records) {
      if (rec.round > throughRound || rec.teamIndex < 0) continue;
      const key = rec.sim * teamsPerSim + rec.teamIndex;
      let c = counts.get(key);
      if (!c) {
        c = { QB: 0, RB: 0, WR: 0, TE: 0 };
        counts.set(key, c);
      }
      const pos = rec.position as Position;
      if (POSITIONS.includes(pos)) c[pos] += 1;
    }

    const totals = { QB: 0, RB: 0, WR: 0, TE: 0, FLEX: 0, Bench: 0 };
    for (const c of counts.values()) {
      totals.QB += c.QB;
      totals.RB += c.RB;
      totals.WR += c.WR;
      totals.TE += c.TE;
      // Slot classification: dedicated starters first, then flex capacity,
      // remainder is bench.
      const flexCapacity = league.flexSlots + (league.superflex ? 1 : 0);
      const surplusFlexEligible =
        Math.max(0, c.RB - league.rbSlots) +
        Math.max(0, c.WR - league.wrSlots) +
        Math.max(0, c.TE - league.teSlots) +
        (league.superflex ? Math.max(0, c.QB - league.qbSlots) : 0);
      const flexUsed = Math.min(flexCapacity, surplusFlexEligible);
      const starters =
        Math.min(c.QB, league.qbSlots) +
        Math.min(c.RB, league.rbSlots) +
        Math.min(c.WR, league.wrSlots) +
        Math.min(c.TE, league.teSlots);
      const totalPlayers = c.QB + c.RB + c.WR + c.TE;
      totals.FLEX += flexUsed;
      totals.Bench += Math.max(0, totalPlayers - starters - flexUsed);
    }

    const label =
      throughRound === totalRounds
        ? "Final roster"
        : `After Round ${throughRound}`;
    return {
      label,
      throughRound,
      avg: {
        QB: totals.QB / totalTeams,
        RB: totals.RB / totalTeams,
        WR: totals.WR / totalTeams,
        TE: totals.TE / totalTeams,
        FLEX: totals.FLEX / totalTeams,
        Bench: totals.Bench / totalTeams,
      },
    };
  });
}
