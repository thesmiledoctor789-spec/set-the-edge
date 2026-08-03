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
  fillsStarter,
  defaultMarketBehaviorConfig,
} from "@/lib/simulation/marketBehaviorEngine";
import type { DecisionConfig } from "./decisionConfig";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

// ── Player Value Score ─────────────────────────────────────────────────────────
// Value over replacement: a player is worth his PlayerValueEngine points
// ABOVE the replacement-level player at his position — where replacement
// level is set by the league's REMAINING starter demand (unfilled dedicated
// slots plus flex/superflex appetite across every roster, via the
// MarketBehaviorEngine's own roster assessment). Points a roster can never
// start are worth nothing: in a 1-QB league, once most teams have their
// starter, the QB baseline sits right below the top remaining QBs and a
// backup QB's raw points stop inflating his value. No caps or rules — a
// smooth consequence of roster construction.

export function buildValueScorer(
  draft: Draft,
  userTeam: Team,
  values: ReadonlyMap<string, PlayerValue>,
): (playerId: string) => number {
  // League-wide remaining demand per position.
  const demand: Record<string, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  let flexDemand = 0;
  for (const team of draft.teams) {
    const needs = assessRoster(
      draft,
      team,
      defaultMarketBehaviorConfig.backupTailRounds,
    );
    for (const pos of ["QB", "RB", "WR", "TE"]) {
      demand[pos] += needs.starterNeeds[pos] ?? 0;
    }
    flexDemand += needs.flexNeeds;
    demand.QB += needs.superflexNeeds;
  }
  // Flex appetite is shared by the flex-eligible positions.
  for (const pos of ["RB", "WR", "TE"]) demand[pos] += flexDemand / 3;

  // Replacement baseline per position: the FP of the first available
  // player BEYOND the remaining demand at that position.
  const byPosition = new Map<string, number[]>();
  for (const p of draft.availablePlayers) {
    const pos = p.position.toUpperCase();
    const list = byPosition.get(pos) ?? [];
    list.push(values.get(p.playerId)?.fantasyPoints ?? 0);
    byPosition.set(pos, list);
  }
  const baseline = new Map<string, number>();
  for (const [pos, list] of byPosition) {
    list.sort((a, b) => b - a);
    const n = Math.round(demand[pos] ?? 0);
    // With no remaining demand there is no replacement to consume —
    // baseline 0 (the user-conditioned incumbent floor still applies for
    // pure depth). When demand exhausts the pool, replacement level is
    // "nothing available": baseline 0 as well.
    baseline.set(pos, n > 0 && n < list.length ? list[n] : 0);
  }

  // User-conditioned depth baseline: when the user's appetite at a
  // position is already filled, a new player at that position only plays
  // by displacing the user's weakest rostered player there.
  const userNeeds = assessRoster(
    draft,
    userTeam,
    defaultMarketBehaviorConfig.backupTailRounds,
  );
  const weakestRostered = new Map<string, number>();
  for (const p of userTeam.roster) {
    const pos = p.position.toUpperCase();
    const fp = values.get(p.playerId)?.fantasyPoints ?? 0;
    const prev = weakestRostered.get(pos);
    if (prev === undefined || fp < prev) weakestRostered.set(pos, fp);
  }

  // Normalize value-over-replacement across the pool.
  const positionOf = new Map(
    draft.availablePlayers.map((p) => [p.playerId, p.position.toUpperCase()]),
  );
  const vorOf = (playerId: string) => {
    const pos = positionOf.get(playerId) ?? "";
    const fp = values.get(playerId)?.fantasyPoints ?? 0;
    let base = baseline.get(pos) ?? 0;
    if (!fillsStarter(pos, userNeeds)) {
      // Pure depth for THIS roster — must beat the user's weakest player
      // at the position to ever see the lineup.
      base = Math.max(base, weakestRostered.get(pos) ?? base);
    }
    return Math.max(0, fp - base);
  };
  let maxVor = 0;
  for (const p of draft.availablePlayers) {
    maxVor = Math.max(maxVor, vorOf(p.playerId));
  }
  return (playerId) =>
    maxVor > 0 ? clamp01(vorOf(playerId) / maxVor) : 0;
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
    mix.starter + mix.flex + mix.need + mix.balance + mix.timing || 1;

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
    // Timing: the engine's premature-backup signal (QB/TE) — 1 unless
    // this pick would be an early backup at a onesie position.
    const timingScore =
      componentScores.qbTimingScore * componentScores.teTimingScore;
    const score = clamp01(
      (mix.starter * componentScores.starterScore +
        mix.flex * componentScores.flexScore +
        mix.need * componentScores.needScore +
        mix.balance * componentScores.balanceScore +
        mix.timing * timingScore) /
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

// ── User Preference Score ──────────────────────────────────────────────────────
// The User Draft Profile's signals blended under a configurable mix. Every
// sub-signal is neutral at 0.5 so players the user has no opinion about
// are unaffected. Preferences INFLUENCE recommendations — the component
// never overrides the engine; the strength slider only scales its outer
// weight.

/** How many user-rank spots behind their best available pick it takes for
 *  the rank signal to fully fade. */
const RANK_DELTA_SPAN = 24;
/** Tiers at or past this count as fully faded tier signal. */
const TIER_SPAN = 10;

export function buildUserPreferenceScorer(
  draft: Draft,
  profile: UserDraftProfile | null | undefined,
  config: DecisionConfig,
): (playerId: string) => number {
  const mix = config.userPreferenceMix;
  if (!profile || Object.keys(profile.players).length === 0) {
    return () => 0.5;
  }

  // The rank signal is ORDINAL: the user's best-ranked AVAILABLE player
  // scores 1.0 and the signal fades over RANK_DELTA_SPAN spots of their
  // own ranking — a cheat sheet is about the user's order, not about how
  // far it deviates from consensus.
  let minUserRank = Infinity;
  for (const p of draft.availablePlayers) {
    const r = profile.players[p.playerId]?.rankOverride;
    if (r !== undefined && r < minUserRank) minUserRank = r;
  }

  return (playerId) => {
    const pref = profile.players[playerId];
    if (!pref) return 0.5;

    // Blend ONLY the signals the user actually set — unset signals are
    // absent, not averaged in as neutral, so a lone fade or favorite is
    // never diluted to near-neutrality.
    let num = 0;
    let den = 0;
    if (pref.rankOverride !== undefined && Number.isFinite(minUserRank)) {
      num +=
        mix.rank *
        clamp01(1 - (pref.rankOverride - minUserRank) / RANK_DELTA_SPAN);
      den += mix.rank;
    }
    if (pref.tier !== undefined) {
      num += mix.tier * clamp01(1 - (pref.tier - 1) / TIER_SPAN);
      den += mix.tier;
    }
    if (pref.favorite) {
      // Slightly below a #1 rank so an explicit top ranking always beats
      // a bare star in cheat-sheet (absolute) mode.
      num += mix.favorite * 0.9;
      den += mix.favorite;
    }
    if (pref.fade) {
      num += mix.fade * 0;
      den += mix.fade;
    }
    return den > 0 ? clamp01(num / den) : 0.5;
  };
}
