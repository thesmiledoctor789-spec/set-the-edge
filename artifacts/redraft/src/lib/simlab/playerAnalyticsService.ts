import { StudyResult } from "./simulationAnalyticsService";

/**
 * PlayerAnalyticsService — per-player draft statistics computed from raw
 * simulation pick records. Consumes Simulation Engine outputs only.
 */

export interface PlayerAnalyticsRow {
  playerId: string;
  name: string;
  position: string;
  adp: number;
  timesDrafted: number;
  avgPick: number | null;
  medianPick: number | null;
  earliestPick: number | null;
  latestPick: number | null;
  stdDev: number | null;
  /** Cumulative % of simulations in which the player was drafted by end of round r (index r-1). */
  draftedByRoundPct: number[];
  /** Every simulated overall pick for this player (for distribution charts). */
  picks: number[];
}

export function buildPlayerAnalytics(study: StudyResult): PlayerAnalyticsRow[] {
  const picksByPlayer = new Map<string, number[]>();
  const roundCounts = new Map<string, number[]>();

  for (const rec of study.records) {
    let picks = picksByPlayer.get(rec.playerId);
    if (!picks) {
      picks = [];
      picksByPlayer.set(rec.playerId, picks);
      roundCounts.set(rec.playerId, new Array(study.totalRounds).fill(0));
    }
    picks.push(rec.overallPick);
    const rounds = roundCounts.get(rec.playerId)!;
    const idx = Math.min(rec.round, study.totalRounds) - 1;
    rounds[idx] += 1;
  }

  return study.pool.map((player) => {
    const picks = (picksByPlayer.get(player.playerId) ?? []).slice().sort((a, b) => a - b);
    const n = picks.length;
    if (n === 0) {
      return {
        playerId: player.playerId,
        name: player.name,
        position: player.position,
        adp: player.adp,
        timesDrafted: 0,
        avgPick: null,
        medianPick: null,
        earliestPick: null,
        latestPick: null,
        stdDev: null,
        draftedByRoundPct: new Array(study.totalRounds).fill(0),
        picks: [],
      };
    }
    const sum = picks.reduce((s, p) => s + p, 0);
    const avg = sum / n;
    const median =
      n % 2 === 1 ? picks[(n - 1) / 2] : (picks[n / 2 - 1] + picks[n / 2]) / 2;
    const variance = picks.reduce((s, p) => s + (p - avg) ** 2, 0) / n;

    const perRound = roundCounts.get(player.playerId)!;
    const cumulativePct: number[] = [];
    let cum = 0;
    for (let r = 0; r < study.totalRounds; r++) {
      cum += perRound[r];
      cumulativePct.push((cum / study.simulations) * 100);
    }

    return {
      playerId: player.playerId,
      name: player.name,
      position: player.position,
      adp: player.adp,
      timesDrafted: n,
      avgPick: avg,
      medianPick: median,
      earliestPick: picks[0],
      latestPick: picks[n - 1],
      stdDev: Math.sqrt(variance),
      draftedByRoundPct: cumulativePct,
      picks,
    };
  });
}
