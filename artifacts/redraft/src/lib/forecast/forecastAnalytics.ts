// DraftForecastEngine v1.0 — aggregation analytics.
//
// Pure functions that turn raw simulation outcomes into forecast products.
// No draft logic lives here; inputs are immutable records and end states.
import type { Draft } from "@/lib/draft/models";
import type {
  ForecastPickRecord,
  PlayerForecast,
  PositionForecast,
  TeamForecast,
} from "./forecastModels";

/** The state of one simulation at the user's next pick. */
export interface SimEndState {
  availablePlayerIds: Set<string>;
  remainingByPosition: Record<string, number>;
  remainingTop120ByPosition: Record<string, number>;
  /** Ordered pick-sequence of positions per team (draft order). */
  rostersByTeam: Map<string, string[]>;
}

const POSITIONS = ["QB", "RB", "WR", "TE"];

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function stdDev(values: number[], mean: number): number {
  if (values.length <= 1) return 0;
  const variance =
    values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export function buildPlayerForecasts(
  currentDraft: Draft,
  sims: number,
  records: readonly ForecastPickRecord[],
  endStates: readonly SimEndState[],
): PlayerForecast[] {
  const picksByPlayer = new Map<string, number[]>();
  for (const r of records) {
    const arr = picksByPlayer.get(r.playerId) ?? [];
    arr.push(r.overallPick);
    picksByPlayer.set(r.playerId, arr);
  }
  const timesAvailableById = new Map<string, number>();
  for (const s of endStates) {
    for (const id of s.availablePlayerIds) {
      timesAvailableById.set(id, (timesAvailableById.get(id) ?? 0) + 1);
    }
  }

  return currentDraft.availablePlayers.map((p) => {
    const picks = (picksByPlayer.get(p.playerId) ?? []).slice().sort(
      (a, b) => a - b,
    );
    const timesDrafted = picks.length;
    const timesAvailable = timesAvailableById.get(p.playerId) ?? 0;
    const chanceAvailable = timesAvailable / sims;
    const avg =
      timesDrafted > 0
        ? picks.reduce((s, x) => s + x, 0) / timesDrafted
        : null;

    // Distribution of simulated draft positions (% of ALL simulations).
    const counts = new Map<number, number>();
    for (const pick of picks) counts.set(pick, (counts.get(pick) ?? 0) + 1);
    const pickDistribution = [...counts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([pick, count]) => ({
        pick,
        count,
        pct: (count / sims) * 100,
      }));

    return {
      playerId: p.playerId,
      name: p.name,
      position: p.position.toUpperCase(),
      adp: p.adp,
      chanceAvailable,
      chanceDraftedBeforeUserPick: timesDrafted / sims,
      availabilityPct: chanceAvailable * 100,
      timesAvailable,
      timesDrafted,
      avgPick: avg,
      medianPick: timesDrafted > 0 ? median(picks) : null,
      earliestPick: timesDrafted > 0 ? picks[0] : null,
      latestPick: timesDrafted > 0 ? picks[picks.length - 1] : null,
      stdDev: avg !== null ? stdDev(picks, avg) : null,
      diffFromAdp: avg !== null ? avg - p.adp : null,
      pickDistribution,
    };
  });
}

export function buildPositionForecasts(
  sims: number,
  records: readonly ForecastPickRecord[],
  endStates: readonly SimEndState[],
): PositionForecast[] {
  // Window pick sequences per simulation (draft order) for run analysis.
  const seqBySim = new Map<number, string[]>();
  for (const r of records) {
    const seq = seqBySim.get(r.sim) ?? [];
    seq.push(r.position);
    seqBySim.set(r.sim, seq);
  }

  return POSITIONS.map((pos) => {
    let remainingSum = 0;
    let remainingTop120Sum = 0;
    for (const s of endStates) {
      remainingSum += s.remainingByPosition[pos] ?? 0;
      remainingTop120Sum += s.remainingTop120ByPosition[pos] ?? 0;
    }

    const draftedCounts: number[] = [];
    const longestRuns: number[] = [];
    for (const seq of seqBySim.values()) {
      let drafted = 0;
      let longest = 0;
      let current = 0;
      for (const p of seq) {
        if (p === pos) {
          drafted++;
          current++;
          longest = Math.max(longest, current);
        } else {
          current = 0;
        }
      }
      draftedCounts.push(drafted);
      longestRuns.push(longest);
    }
    const avgDrafted =
      draftedCounts.length > 0
        ? draftedCounts.reduce((s, x) => s + x, 0) / draftedCounts.length
        : 0;
    const avgLongestRun =
      longestRuns.length > 0
        ? longestRuns.reduce((s, x) => s + x, 0) / longestRuns.length
        : 0;

    return {
      position: pos,
      expectedRemaining: remainingSum / sims,
      expectedRemainingTop120: remainingTop120Sum / sims,
      avgDraftedInWindow: avgDrafted,
      avgLongestRun,
      runVolatility: stdDev(longestRuns, avgLongestRun),
    };
  });
}

export function buildTeamForecasts(
  currentDraft: Draft,
  sims: number,
  endStates: readonly SimEndState[],
): TeamForecast[] {
  return currentDraft.teams.map((team) => {
    const countSums: Record<string, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
    const constructionCounts = new Map<string, number>();
    for (const s of endStates) {
      const seq = s.rostersByTeam.get(team.id) ?? [];
      for (const pos of seq) countSums[pos] = (countSums[pos] ?? 0) + 1;
      const signature = seq.join("-") || "(empty)";
      constructionCounts.set(
        signature,
        (constructionCounts.get(signature) ?? 0) + 1,
      );
    }
    let mostCommonConstruction = "(empty)";
    let best = 0;
    for (const [sig, count] of constructionCounts) {
      if (count > best) {
        best = count;
        mostCommonConstruction = sig;
      }
    }
    const avgCounts: Record<string, number> = {};
    for (const pos of POSITIONS) avgCounts[pos] = countSums[pos] / sims;

    return {
      teamId: team.id,
      teamName: team.name,
      draftSlot: team.draftSlot,
      isUserTeam: team.isUserTeam,
      avgCounts,
      mostCommonConstruction,
      constructionShare: sims > 0 ? best / sims : 0,
    };
  });
}
