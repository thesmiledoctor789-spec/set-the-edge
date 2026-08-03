import { League } from "@/lib/league";
import { PlayerSeed } from "@/lib/draft/models";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import { simulateNextPick } from "@/lib/simulation/simulationEngine";
import type { ComponentScores } from "@/lib/simulation/marketBehaviorEngine";

/**
 * SimulationAnalyticsService — runs full simulated drafts using ONLY the
 * existing Simulation Engine (consumed exactly as future recommendation
 * algorithms will) and collects raw pick records for the analytics services.
 * Never modifies draft logic.
 */

export interface PickRecord {
  sim: number;
  overallPick: number;
  round: number;
  teamIndex: number;
  playerId: string;
  position: string;
  /** MarketBehaviorEngine total score for the selected player. */
  totalScore: number;
  /** MarketBehaviorEngine component scores for the selected player. */
  componentScores: ComponentScores;
}

export interface StudyResult {
  records: PickRecord[];
  simulations: number;
  league: League;
  pool: PlayerSeed[];
  leagueSize: number;
  totalRounds: number;
  seed: number;
}

export interface StudyOptions {
  league: League;
  pool: PlayerSeed[];
  simulations: number;
  seed?: number;
  userDraftSlot: number;
  onProgress?: (completed: number, total: number) => void;
}

/** Deterministic PRNG so studies are reproducible from a seed. */
export function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function runSimulationStudy(
  opts: StudyOptions,
): Promise<StudyResult> {
  const { league, pool, simulations, userDraftSlot, onProgress } = opts;
  const seed =
    opts.seed !== undefined && Number.isFinite(opts.seed)
      ? opts.seed
      : Math.floor(Math.random() * 2 ** 31);

  const records: PickRecord[] = [];
  const leagueSize = league.size;
  const totalRounds = computeTotalRounds(league);

  let lastYield = performance.now();
  for (let sim = 0; sim < simulations; sim++) {
    const rng = mulberry32((seed + sim * 9973) | 0);
    let draft = createDraft(league, pool, { userDraftSlot });
    const teamIndexById = new Map(draft.teams.map((t, i) => [t.id, i]));

    while (!draft.draftComplete && draft.availablePlayers.length > 0) {
      const { playerId, debug } = simulateNextPick(draft, { rng });
      records.push({
        sim,
        overallPick: debug.overallPick,
        round: Math.ceil(debug.overallPick / leagueSize),
        teamIndex: teamIndexById.get(debug.teamId) ?? -1,
        playerId,
        position: debug.position,
        totalScore: debug.totalScore,
        componentScores: debug.componentScores,
      });
      draft = draftPlayer(draft, playerId);
    }

    // Yield to the UI thread periodically so long studies don't freeze it.
    if (performance.now() - lastYield > 40) {
      onProgress?.(sim + 1, simulations);
      await new Promise((r) => setTimeout(r, 0));
      lastYield = performance.now();
    }
  }
  onProgress?.(simulations, simulations);

  return {
    records,
    simulations,
    league,
    pool,
    leagueSize,
    totalRounds,
    seed,
  };
}

function computeTotalRounds(league: League): number {
  return (
    league.qbSlots +
    league.rbSlots +
    league.wrSlots +
    league.teSlots +
    league.flexSlots +
    (league.superflex ? 1 : 0) +
    league.benchSpots
  );
}
