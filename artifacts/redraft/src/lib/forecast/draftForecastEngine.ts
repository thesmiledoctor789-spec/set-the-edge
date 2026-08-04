// DraftForecastEngine v1.0
//
// Forecasts what is likely to happen between the user's current pick and
// their next pick by running many simulations and aggregating the results.
//
// This is NOT the Recommendation Engine and NOT the Simulation Engine:
// it contains no draft logic of its own. It only ORCHESTRATES the existing
// engines (DraftEngine for state transitions, SimulationEngine — which
// delegates scoring to the MarketBehaviorEngine — for CPU picks) and
// AGGREGATES the outcomes into probability data. It never modifies the
// production Draft (the Draft Engine is immutable: every advance produces
// a new Draft object, so the caller's draft is untouched).
import type { Draft } from "@/lib/draft/models";
import { draftPlayer } from "@/lib/draft/engine";
import { simulateNextPick } from "@/lib/simulation/simulationEngine";
import { mulberry32 } from "@/lib/simlab/simulationAnalyticsService";
import type {
  Forecast,
  ForecastOptions,
  ForecastPickRecord,
} from "./forecastModels";
import {
  buildPlayerForecasts,
  buildPositionForecasts,
  buildTeamForecasts,
  type SimEndState,
} from "./forecastAnalytics";

export const DRAFT_FORECAST_ENGINE_VERSION = "1.0.0";

/** Supported simulation counts for forecast runs. */
export const FORECAST_SIMULATION_COUNTS = [100, 500, 1000, 2500, 5000];

/**
 * Runs `simulationCount` simulations from the current draft state, each
 * advanced by the Simulation Engine and stopped immediately before the
 * user's next pick, then aggregates the results into a Forecast.
 *
 * Asynchronous and chunked: yields to the UI thread periodically and
 * reports progress via options.onProgress.
 */
export async function forecastNextPick(
  currentDraft: Draft,
  simulationCount: number,
  options: ForecastOptions = {},
): Promise<Forecast> {
  const sims = Math.max(1, Math.floor(simulationCount));
  const seed =
    options.seed !== undefined && Number.isFinite(options.seed)
      ? options.seed
      : Math.floor(Math.random() * 2 ** 31);

  const userTeam = currentDraft.teams.find((t) => t.isUserTeam);
  if (!userTeam) throw new Error("No user team in this draft.");
  if (currentDraft.draftComplete) {
    throw new Error("Cannot forecast because the draft is complete.");
  }

  // If the user is on the clock right now, their CURRENT pick must be
  // advanced (via market behavior, as a proxy) so the window can reach
  // their NEXT pick. Surfaced on the Forecast as userProxyPickIncluded.
  const userProxyPickIncluded =
    currentDraft.currentTeamOnClock === userTeam.id;

  const records: ForecastPickRecord[] = [];
  const endStates: SimEndState[] = [];
  let userNextOverallPick: number | null = null;

  let lastYield = performance.now();
  for (let sim = 0; sim < sims; sim++) {
    const rng = mulberry32((seed + sim * 9973) | 0);
    let draft = currentDraft; // immutable — advancing never mutates it
    let advancedUserProxy = false;

    while (!draft.draftComplete && draft.availablePlayers.length > 0) {
      const onClockIsUser = draft.currentTeamOnClock === userTeam.id;
      if (onClockIsUser && (!userProxyPickIncluded || advancedUserProxy)) {
        break; // stop immediately before the user's next pick
      }
      if (onClockIsUser) advancedUserProxy = true;
      const { playerId, debug } = simulateNextPick(draft, { rng });
      records.push({
        sim,
        overallPick: debug.overallPick,
        teamId: debug.teamId,
        playerId,
        position: debug.position,
      });
      draft = draftPlayer(draft, playerId);
    }

    if (userNextOverallPick === null && !draft.draftComplete) {
      userNextOverallPick = draft.currentOverallPick;
    }
    endStates.push({
      availablePlayerIds: new Set(
        draft.availablePlayers.map((p) => p.playerId),
      ),
      remainingByPosition: countRemaining(draft),
      remainingTop120ByPosition: countRemaining(draft, 120),
      rostersByTeam: new Map(
        draft.teams.map((t) => [
          t.id,
          t.roster.map((p) => p.position.toUpperCase()),
        ]),
      ),
    });

    if (performance.now() - lastYield > 40) {
      options.onProgress?.(sim + 1, sims);
      await new Promise((r) => setTimeout(r, 0));
      lastYield = performance.now();
    }
  }
  options.onProgress?.(sims, sims);

  return {
    fromOverallPick: currentDraft.currentOverallPick,
    userNextOverallPick,
    windowSize:
      userNextOverallPick !== null
        ? userNextOverallPick - currentDraft.currentOverallPick
        : records.length / Math.max(1, sims),
    simulations: sims,
    seed,
    userProxyPickIncluded,
    players: buildPlayerForecasts(currentDraft, sims, records, endStates),
    positions: buildPositionForecasts(sims, records, endStates),
    teams: buildTeamForecasts(currentDraft, sims, endStates),
    records,
  };
}

function countRemaining(
  draft: Draft,
  adpLimit?: number,
): Record<string, number> {
  const counts: Record<string, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  for (const p of draft.availablePlayers) {
    if (adpLimit !== undefined && p.adp > adpLimit) continue;
    const pos = p.position.toUpperCase();
    counts[pos] = (counts[pos] ?? 0) + 1;
  }
  return counts;
}
