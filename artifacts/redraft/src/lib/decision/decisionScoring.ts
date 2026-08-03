// DecisionEngine v0.1 — component scorers.
//
// Each scorer CONSUMES another engine's output and normalizes it to 0–1.
// The Decision Engine never knows HOW a metric was produced — it only maps
// engine outputs onto comparable scores. No metric is recalculated here,
// and no scoring policy is hardcoded: every blend lives in DecisionConfig.
import type { Draft, Player, Team } from "@/lib/draft/models";
import type { PlayerValue } from "@/lib/values/playerValueService";
import type { PlayerForecast, Forecast } from "@/lib/forecast/forecastModels";
import {
  assessRoster,
  evaluateCandidate,
  defaultMarketBehaviorConfig,
} from "@/lib/simulation/marketBehaviorEngine";
import type { DecisionConfig } from "./decisionConfig";

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

// ── Player Value Score ─────────────────────────────────────────────────────────
// PlayerValueEngine output (fantasy points under this league's scoring),
// min-max normalized across the currently available pool.

export function buildValueScorer(
  availablePlayers: readonly Player[],
  values: ReadonlyMap<string, PlayerValue>,
): (playerId: string) => number {
  let min = Infinity;
  let max = -Infinity;
  for (const p of availablePlayers) {
    const fp = values.get(p.playerId)?.fantasyPoints ?? 0;
    min = Math.min(min, fp);
    max = Math.max(max, fp);
  }
  const range = max - min;
  return (playerId) => {
    const fp = values.get(playerId)?.fantasyPoints ?? 0;
    return range > 0 ? clamp01((fp - min) / range) : 0.5;
  };
}

// ── Forecast Score ─────────────────────────────────────────────────────────────
// DraftForecastEngine output: likelihood the player will NOT reach the
// user's next pick. Unlikely survivors ⇒ higher urgency.

export function forecastScore(forecast: PlayerForecast | undefined): number {
  if (!forecast) return 0;
  return clamp01(forecast.chanceDraftedBeforeUserPick);
}

// ── Roster Fit Score ───────────────────────────────────────────────────────────
// A tunable composition of the MarketBehaviorEngine's OWN normalized
// component outputs for the user's team (need / starter / flex / balance).
// The Decision Engine adds no scoring policy of its own — the mix weights
// live in DecisionConfig and the component semantics belong entirely to
// the MarketBehaviorEngine.

export interface RosterFitResult {
  score: number;
  kind: "starter" | "flex" | "depth";
}

export function buildRosterFitScorer(
  draft: Draft,
  userTeam: Team,
  config: DecisionConfig,
): (player: Player) => RosterFitResult {
  const needs = assessRoster(
    draft,
    userTeam,
    defaultMarketBehaviorConfig.backupTailRounds,
  );
  const mix = config.rosterFitMix;
  const mixTotal =
    mix.starter + mix.flex + mix.need + mix.balance || 1;

  return (player) => {
    const { componentScores } = evaluateCandidate(
      draft,
      userTeam,
      player,
      // Deterministic: the random component is weight-0 by default and
      // draws no rng in that case.
      {},
      { needs, rank: 0 },
    );
    const score = clamp01(
      (mix.starter * componentScores.starterScore +
        mix.flex * componentScores.flexScore +
        mix.need * componentScores.needScore +
        mix.balance * componentScores.balanceScore) /
        mixTotal,
    );
    const kind: RosterFitResult["kind"] =
      componentScores.starterScore >= 1
        ? "starter"
        : componentScores.flexScore >= 1
          ? "flex"
          : "depth";
    return { score, kind };
  };
}

// ── Market Pressure Score ──────────────────────────────────────────────────────
// How aggressively the market is likely to take this player before the
// user's next selection. Blends two engine outputs (blend tunable in
// DecisionConfig):
//  • DraftForecastEngine: earliness-weighted draft probability — being
//    drafted immediately is maximum pressure; surviving deep into the
//    window is low pressure.
//  • MarketBehaviorEngine: average demand (need component of
//    evaluateCandidate) across ONLY the opponents who actually pick
//    inside the forecast window (derived from forecast records).

export function buildOpponentDemandScorer(
  draft: Draft,
  userTeam: Team,
  forecast: Forecast,
): (player: Player) => number {
  // Teams that actually draft inside the window, per the forecast's own
  // simulated pick records — not every opponent in the league.
  const windowTeamIds = new Set(
    forecast.records.map((r) => r.teamId),
  );
  windowTeamIds.delete(userTeam.id); // proxy pick, if present
  const contexts = draft.teams
    .filter((t) => windowTeamIds.has(t.id))
    .map((team) => ({
      team,
      needs: assessRoster(
        draft,
        team,
        defaultMarketBehaviorConfig.backupTailRounds,
      ),
    }));
  return (player) => {
    if (contexts.length === 0) return 0;
    let sum = 0;
    for (const { team, needs } of contexts) {
      const { componentScores } = evaluateCandidate(
        draft,
        team,
        player,
        {},
        { needs, rank: 0 },
      );
      sum += componentScores.needScore;
    }
    return clamp01(sum / contexts.length);
  };
}

export function marketPressureScore(
  playerForecast: PlayerForecast | undefined,
  forecast: Forecast,
  opponentDemand: number,
  config: DecisionConfig,
): number {
  if (!playerForecast) return 0;
  const windowSize = Math.max(1, forecast.windowSize);
  // Earliness-weighted draft probability over the pick distribution.
  let earlinessWeighted = 0;
  for (const bin of playerForecast.pickDistribution) {
    const depth = clamp01(
      (bin.pick - forecast.fromOverallPick) / windowSize,
    );
    earlinessWeighted += (bin.count / forecast.simulations) * (1 - depth);
  }
  const { earliness, demand } = config.marketPressureMix;
  const total = earliness + demand || 1;
  return clamp01(
    (earliness * earlinessWeighted + demand * opponentDemand) / total,
  );
}
