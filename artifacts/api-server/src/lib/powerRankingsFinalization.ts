import {
  isFantasyWeekFinalized,
} from "./fantasyWeekFinalization";

export interface FinalizationTeam {
  teamId: string;
  providerTeamId: string | null;
}

export interface FinalizationParticipant {
  teamId: string | null;
  providerTeamId: string | null;
}

export interface FinalizationMatchup {
  season: number;
  week: number;
  matchupId: string | null;
  completionState: string;
  participants: FinalizationParticipant[];
}

export interface MatchupFinalizationEvaluation {
  completionState: string;
  cutoffPassed: boolean;
  sameSeason: boolean;
  structurallyValid: boolean;
  invalidatesSos: boolean;
  invalidReason: string | null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function validMatchupId(value: string | null): boolean {
  if (value === null || !/^\d+$/.test(value)) return false;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0;
}

function resolveTeam(
  participant: FinalizationParticipant,
  teams: readonly FinalizationTeam[],
): FinalizationTeam | null {
  const teamId = text(participant.teamId);
  const providerTeamId = text(participant.providerTeamId);
  if (teamId !== null) {
    const matches = teams.filter((team) => team.teamId === teamId);
    if (
      matches.length !== 1 ||
      (providerTeamId !== null &&
        text(matches[0]!.providerTeamId) !== providerTeamId)
    ) {
      return null;
    }
    return matches[0]!;
  }
  if (providerTeamId === null) return null;
  const matches = teams.filter(
    (team) => text(team.providerTeamId) === providerTeamId,
  );
  return matches.length === 1 ? matches[0]! : null;
}

function structuralValidity(
  matchup: FinalizationMatchup,
  teams: readonly FinalizationTeam[],
  leagueSeason: number | string,
): boolean {
  if (
    String(matchup.season) !== String(leagueSeason) ||
    !Number.isInteger(matchup.week) ||
    matchup.week < 1 ||
    matchup.week > 18 ||
    !validMatchupId(text(matchup.matchupId)) ||
    matchup.participants.length !== 2
  ) {
    return false;
  }
  const resolved = matchup.participants.map((participant) =>
    resolveTeam(participant, teams),
  );
  return (
    resolved.every((team): team is FinalizationTeam => team !== null) &&
    new Set(resolved.map((team) => team.teamId)).size === 2
  );
}

/**
 * Derive an effective state for Power Rankings without mutating the overview
 * or persisted completion_state. An absent `now` intentionally disables
 * cutoff derivation so pure callers remain deterministic; the service captures
 * one clock value and passes it explicitly.
 */
export function evaluateMatchupFinalization(
  matchup: FinalizationMatchup,
  teams: readonly FinalizationTeam[],
  leagueSeason: number | string,
  now?: Date,
): MatchupFinalizationEvaluation {
  const sameSeason = String(matchup.season) === String(leagueSeason);
  const structurallyValid = structuralValidity(matchup, teams, leagueSeason);
  const cutoffPassed =
    now !== undefined &&
    isFantasyWeekFinalized(leagueSeason, matchup.week, now);
  const rawComplete = matchup.completionState === "COMPLETE";
  const invalidReason = !structurallyValid
    ? "Matchup is not a valid two-team persisted pairing"
    : null;
  if (rawComplete && structurallyValid) {
    return {
      completionState: "COMPLETE",
      cutoffPassed,
      sameSeason,
      structurallyValid,
      invalidatesSos: false,
      invalidReason: null,
    };
  }
  if (rawComplete && !structurallyValid) {
    return {
      completionState: "UNKNOWN",
      cutoffPassed,
      sameSeason,
      structurallyValid,
      invalidatesSos: sameSeason,
      invalidReason,
    };
  }
  if (cutoffPassed && structurallyValid) {
    return {
      completionState: "COMPLETE",
      cutoffPassed,
      sameSeason,
      structurallyValid,
      invalidatesSos: false,
      invalidReason: null,
    };
  }
  return {
    completionState: matchup.completionState,
    cutoffPassed,
    sameSeason,
    structurallyValid,
    invalidatesSos: cutoffPassed && sameSeason && !structurallyValid,
    invalidReason,
  };
}