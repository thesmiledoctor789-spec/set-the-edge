import { LeagueOverviewMatchup, LeagueStandingRow } from "@workspace/api-client-react";

export function getMatchupOutcome(matchup: LeagueOverviewMatchup, participantTeamId: string) {
  // Same test the Matchups and Luck tabs use: trust the reviewed final state
  // when there is one, since the raw state can lag behind after a sync.
  const effective = matchup.effectiveFinalization;
  const final = effective
    ? effective.completionState === "COMPLETE" && effective.structurallyValid !== false && effective.sameSeason !== false
    : matchup.completionState === "COMPLETE";
  if (!final) return null;
  if (matchup.participants.length !== 2) return null;

  const p1 = matchup.participants.find(p => p.teamId === participantTeamId);
  const p2 = matchup.participants.find(p => p.teamId !== participantTeamId);

  if (!p1 || !p2) return null;
  if (p1.score === null || p2.score === null) return null;

  if (p1.score > p2.score) return "W";
  if (p1.score < p2.score) return "L";
  return "T";
}

export function formatRecord(row?: LeagueStandingRow | null) {
  if (!row) return "-";
  const { wins, losses, ties } = row;
  if (wins == null && losses == null && ties == null) return "-";
  return `${wins ?? 0}-${losses ?? 0}${(ties ?? 0) > 0 ? `-${ties}` : ""}`;
}

export function formatPoints(points?: number | null) {
  if (points == null) return "-";
  return points.toFixed(2);
}
