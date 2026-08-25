import type { Draft } from "@/lib/draft/models";

// DecisionEngine v0.1 — shared model types.
//
// The Decision Engine (formerly "Recommendation Engine") is a reusable
// evaluation layer: given the current state and objectives, it scores every
// option. It is NOT a user-facing recommender — it never highlights a best
// player, and downstream products (draft advisor, and later trade / waiver /
// start-sit decision tools) consume its evaluations.

/**
 * Component keys are an open string union: future components (scarcity,
 * tierBreak, replacementValue, byeWeek, risk, ...) plug in as new keys in
 * the config's weight map without any code changes here.
 */
export type DecisionComponentKey =
  | "value"
  | "forecast"
  | "rosterFit"
  | "marketPressure"
  | "userPreference"
  | (string & {});

/** One scored component of an evaluation. */
export interface DecisionComponent {
  key: DecisionComponentKey;
  label: string;
  /** Normalized 0–1 score. */
  score: number;
  /** Weight applied from the active DecisionConfig. */
  weight: number;
  /** score × weight. */
  contribution: number;
}

/** One structured explanation factor. NO natural language generation —
 *  consumers render these however they want. */
export interface DecisionFactor {
  component: DecisionComponentKey;
  direction: "positive" | "negative";
  /** How strongly this factor deviates from the pool average (0–1). */
  magnitude: number;
  /** Machine-readable detail for downstream rendering. */
  data: Record<string, number | string | boolean>;
}

export interface DecisionExplanation {
  topPositiveFactors: DecisionFactor[];
  topNegativeFactors: DecisionFactor[];
}

export type LineupValueRole =
  | "starter"
  | "flex"
  | "superflex"
  | "upgrade"
  | "depth";

/** The full evaluation of one available player. */
export interface DecisionEvaluation {
  playerId: string;
  name: string;
  position: string;
  adp: number;
  /** Weighted additive total of all components. */
  overallScore: number;
  components: DecisionComponent[];
  explanation: DecisionExplanation;
  /** Raw inputs surfaced for detail views (no recomputation downstream). */
  inputs: {
    fantasyPoints: number;
    overallRank: number;
    positionalRank: number;
    chanceAvailable: number;
    chanceDraftedBeforeUserPick: number;
    avgSimulatedPick: number | null;
    opponentDemand: number;
    rosterFitKind: "starter" | "flex" | "depth";
    /** Projected lineup points added over the user's best current replacement. */
    marginalValue?: number;
    /** Effective projected-point threshold the candidate must clear. */
    replacementBaseline?: number;
    /** The usable lineup path that generated marginal value. */
    lineupRole?: LineupValueRole;
    /** Rostered player displaced when this candidate is a true upgrade. */
    displacedPlayerName?: string;
  };
}

/**
 * Optional product policy applied after the shared Decision Engine has scored
 * every player. Policies may remove roster-invalid outcomes; they never invent
 * a parallel score or reorder eligible evaluations.
 */
export interface DecisionEvaluationPolicy {
  id: string;
  isEligible: (
    draft: Draft,
    evaluation: DecisionEvaluation,
    allEvaluations: readonly DecisionEvaluation[],
  ) => boolean;
}
