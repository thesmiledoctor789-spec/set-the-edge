import type { Draft, Team } from "@/lib/draft/models";
import type {
  DecisionEvaluation,
  DecisionEvaluationPolicy,
  LineupValueRole,
} from "@/lib/decision/decisionModels";
import type { DecisionConfigInput } from "@/lib/decision/decisionConfig";

const FIXED_POSITION_CAPS: Readonly<Record<string, number>> = {
  QB: 1,
  K: 1,
  DST: 1,
  TE: 2,
};

const normalizePosition = (position: string) => {
  const normalized = position.toUpperCase();
  return normalized === "DEF" || normalized === "D/ST" ? "DST" : normalized;
};

function positionCount(team: Team, position: string): number {
  return team.roster.filter(
    (player) => normalizePosition(player.position) === position,
  ).length;
}

/**
 * A third TE is only recommendation-eligible when it is a genuine, large
 * optimized-lineup upgrade—not merely bench depth.
 */
export function isExtraordinaryFlockTeUpgrade({
  fantasyPoints,
  marginalValue,
  lineupRole,
}: {
  fantasyPoints: number;
  marginalValue: number;
  lineupRole: LineupValueRole | undefined;
}): boolean {
  const requiredGain = Math.max(25, fantasyPoints * 0.12);
  return lineupRole === "upgrade" && marginalValue >= requiredGain;
}

export function isFlockFixedPositionEligible(
  team: Team,
  position: string,
  extraordinaryTeUpgrade = false,
): boolean {
  const normalized = normalizePosition(position);
  const cap = FIXED_POSITION_CAPS[normalized];
  if (cap === undefined) return true;
  const have = positionCount(team, normalized);
  if (have < cap) return true;
  // Exactly one exceptional third TE may pass the normal cap. Once that
  // exception is used, every later TE is ineligible regardless of value.
  return normalized === "TE" && have === cap && extraordinaryTeUpgrade;
}

function fixedRecommendationEligible(
  draft: Draft,
  evaluation: DecisionEvaluation,
): boolean {
  const userTeam = draft.teams.find((team) => team.isUserTeam);
  if (!userTeam) return false;
  const extraordinaryTeUpgrade =
    normalizePosition(evaluation.position) === "TE" &&
    isExtraordinaryFlockTeUpgrade({
      fantasyPoints: evaluation.inputs.fantasyPoints,
      marginalValue: evaluation.inputs.marginalValue ?? 0,
      lineupRole: evaluation.inputs.lineupRole,
    });
  return isFlockFixedPositionEligible(
    userTeam,
    evaluation.position,
    extraordinaryTeUpgrade,
  );
}

export const FLOCK_FIXED_RECOMMENDATION_POLICY: DecisionEvaluationPolicy = {
  id: "flock-fixed-roster-v1",
  isEligible: fixedRecommendationEligible,
};

/** Shared engine configuration for the Fixed historical exercise. */
export const FLOCK_FIXED_DECISION_CONFIG: DecisionConfigInput = {
  rosterFitOpportunityGuard: 1,
};