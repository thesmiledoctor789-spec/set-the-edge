// DecisionEngine v0.1 (formerly "Recommendation Engine")
//
// A reusable evaluation layer: given the current state and objectives,
// score every option. This draft variant answers "how good is drafting
// this player right now?" — future decision products (trade, waiver,
// start/sit, dynasty, best ball) reuse the same pattern: orchestrate the
// specialist engines, combine their outputs with weighted additive scoring.
//
// The Decision Engine NEVER knows how a metric was produced and NEVER
// recalculates one. It consumes:
//   • League Engine        — league settings (roster requirements, scoring)
//   • Draft Engine         — current draft state (immutable)
//   • Projection Engine    — via the Player Value Engine
//   • Player Value Engine  — fantasy points + ranks under league scoring
//   • Market Behavior Engine — roster/demand component outputs
//   • Draft Forecast Engine  — availability probabilities + distributions
//
// Two-phase design: computeDecisionInputs() gathers every engine output
// once (the expensive part); combineDecisions() applies DecisionConfig
// weights as a pure recombination — so re-weighting recomputes instantly
// without touching any engine.
//
// It does NOT recommend players, highlight a best pick, or generate
// natural language. It produces evaluations with structured explanations.
import type { Draft } from "@/lib/draft/models";
import type { League } from "@/lib/league";
import { computePlayerValues } from "@/lib/values/playerValueService";
import type { Forecast } from "@/lib/forecast/forecastModels";
import type {
  DecisionComponent,
  DecisionEvaluation,
  DecisionFactor,
} from "./decisionModels";
import {
  DECISION_COMPONENT_LABELS,
  defaultDecisionConfig,
  type DecisionConfig,
  type DecisionConfigInput,
} from "./decisionConfig";
import {
  buildOpponentDemandScorer,
  buildRosterFitScorer,
  buildUserPreferenceScorer,
  buildValueEvaluator,
  forecastScore,
  marketPressureScore,
} from "./decisionScoring";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";

export const DECISION_ENGINE_VERSION = "0.3.0";

/** How many factors each explanation side keeps. */
const TOP_FACTORS = 3;

/** Cached per-player engine outputs — computed once per draft state +
 *  forecast; weight changes never require recomputing these. Component
 *  scores that depend on config mixes (rosterFit, marketPressure) are
 *  cached at the mix level; only the outer weights recombine for free. */
export interface DecisionInputs {
  players: {
    playerId: string;
    name: string;
    position: string;
    adp: number;
    scores: Record<string, number>;
    inputs: DecisionEvaluation["inputs"];
  }[];
}

function mergeConfig(config: DecisionConfigInput): DecisionConfig {
  return {
    weights: {
      ...defaultDecisionConfig.weights,
      ...(config.weights as Record<string, number> | undefined),
    },
    rosterFitMix: config.rosterFitMix ?? defaultDecisionConfig.rosterFitMix,
    rosterFitOpportunityGuard:
      config.rosterFitOpportunityGuard ??
      defaultDecisionConfig.rosterFitOpportunityGuard,
    marketPressureMix:
      config.marketPressureMix ?? defaultDecisionConfig.marketPressureMix,
    userPreferenceMix:
      config.userPreferenceMix ?? defaultDecisionConfig.userPreferenceMix,
  };
}

/** Phase 1 — gather every engine output once (the expensive part). */
export function computeDecisionInputs(
  draft: Draft,
  league: League,
  forecast: Forecast,
  config: DecisionConfigInput = {},
  // The User Draft Profile — the engine consumes it without knowing where
  // it originated. Preferences never touch CPU drafting or forecasts.
  profile?: UserDraftProfile | null,
): DecisionInputs {
  const cfg = mergeConfig(config);
  const userTeam = draft.teams.find((t) => t.isUserTeam);
  if (!userTeam) throw new Error("No user team in this draft.");

  // Include the user's rostered players so depth baselines can reference
  // the incumbent starters they would displace.
  const values = computePlayerValues(
    [...draft.availablePlayers, ...userTeam.roster],
    league,
  );
  const valueOf = buildValueEvaluator(draft, userTeam, values);
  const rosterFitOf = buildRosterFitScorer(draft, userTeam, cfg);
  const opponentDemandOf = buildOpponentDemandScorer(
    draft,
    userTeam,
    forecast,
  );
  const forecastById = new Map(forecast.players.map((p) => [p.playerId, p]));
  const userPreferenceOf = buildUserPreferenceScorer(draft, profile, cfg);

  return {
    players: draft.availablePlayers.map((player) => {
      const pf = forecastById.get(player.playerId);
      const demand = opponentDemandOf(player);
      const value = values.get(player.playerId);
      const valueEvaluation = valueOf(player.playerId);
      const fit = rosterFitOf(player, valueEvaluation.score);
      return {
        playerId: player.playerId,
        name: player.name,
        position: player.position.toUpperCase(),
        adp: player.adp,
        scores: {
          value: valueEvaluation.score,
          forecast: forecastScore(pf),
          rosterFit: fit.score,
          marketPressure: marketPressureScore(pf, forecast, demand, cfg),
          userPreference: userPreferenceOf(player.playerId),
        },
        inputs: {
          fantasyPoints: value?.fantasyPoints ?? 0,
          overallRank: value?.overallRank ?? 0,
          positionalRank: value?.positionalRank ?? 0,
          chanceAvailable: pf?.chanceAvailable ?? 1,
          chanceDraftedBeforeUserPick: pf?.chanceDraftedBeforeUserPick ?? 0,
          avgSimulatedPick: pf?.avgPick ?? null,
          opponentDemand: demand,
          rosterFitKind: fit.kind,
          marginalValue: valueEvaluation.marginalValue,
          replacementBaseline: valueEvaluation.replacementBaseline,
          lineupRole: valueEvaluation.lineupRole,
          displacedPlayerName: valueEvaluation.displacedPlayerName,
        },
      };
    }),
  };
}

/** Phase 2 — pure recombination of cached scores under the given weights. */
export function combineDecisions(
  inputs: DecisionInputs,
  config: DecisionConfigInput = {},
): DecisionEvaluation[] {
  const cfg = mergeConfig(config);
  const evaluations = inputs.players.map((p) => {
    const components: DecisionComponent[] = Object.entries(cfg.weights)
      .filter(([key, weight]) => key in p.scores || weight !== 0)
      .map(([key, weight]) => {
        const score = p.scores[key] ?? 0; // reserved components score 0
        return {
          key,
          label: DECISION_COMPONENT_LABELS[key] ?? key,
          score,
          weight,
          contribution: score * weight,
        };
      });
    return {
      playerId: p.playerId,
      name: p.name,
      position: p.position,
      adp: p.adp,
      overallScore: components.reduce((s, c) => s + c.contribution, 0),
      components,
      explanation: { topPositiveFactors: [], topNegativeFactors: [] },
      inputs: p.inputs,
    } satisfies DecisionEvaluation;
  });
  attachExplanations(evaluations);
  return evaluations;
}

/** Convenience wrapper: both phases in one call. */
export function evaluateDecisions(
  draft: Draft,
  league: League,
  forecast: Forecast,
  config: DecisionConfigInput = {},
  profile?: UserDraftProfile | null,
): DecisionEvaluation[] {
  return combineDecisions(
    computeDecisionInputs(draft, league, forecast, config, profile),
    config,
  );
}

/**
 * Structured explanations: each player's top positive/negative factors are
 * the weighted contributions deviating most from the POOL AVERAGE — an
 * explanation is about what makes this player different, not restating the
 * global weights. No natural language is generated.
 */
function attachExplanations(evaluations: DecisionEvaluation[]): void {
  if (evaluations.length === 0) return;
  const means = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const e of evaluations) {
    for (const c of e.components) {
      if (c.weight === 0) continue;
      means.set(c.key, (means.get(c.key) ?? 0) + c.contribution);
      counts.set(c.key, (counts.get(c.key) ?? 0) + 1);
    }
  }
  for (const [key, sum] of means) means.set(key, sum / counts.get(key)!);

  for (const e of evaluations) {
    const factors: DecisionFactor[] = e.components
      .filter((c) => c.weight !== 0)
      .map((c) => {
        const deviation = c.contribution - (means.get(c.key) ?? 0);
        return {
          component: c.key,
          direction: deviation >= 0 ? "positive" : "negative",
          magnitude: Math.abs(deviation),
          data: {
            score: c.score,
            weight: c.weight,
            contribution: c.contribution,
            poolAverageContribution: means.get(c.key) ?? 0,
            rosterFitKind: e.inputs.rosterFitKind,
            marginalValue: e.inputs.marginalValue ?? 0,
            replacementBaseline: e.inputs.replacementBaseline ?? 0,
            lineupRole: e.inputs.lineupRole ?? "depth",
            displacedPlayerName: e.inputs.displacedPlayerName ?? "",
            chanceAvailable: e.inputs.chanceAvailable,
            opponentDemand: e.inputs.opponentDemand,
          },
        } satisfies DecisionFactor;
      });
    factors.sort((a, b) => b.magnitude - a.magnitude);
    e.explanation = {
      topPositiveFactors: factors
        .filter((f) => f.direction === "positive")
        .slice(0, TOP_FACTORS),
      topNegativeFactors: factors
        .filter((f) => f.direction === "negative")
        .slice(0, TOP_FACTORS),
    };
  }
}
