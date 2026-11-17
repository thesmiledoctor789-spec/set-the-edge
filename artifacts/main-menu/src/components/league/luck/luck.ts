import type { LeagueOverview, LeagueOverviewMatchup } from "@workspace/api-client-react";

/**
 * Luck = actual wins minus the wins a team's scoring deserved.
 *
 * "Deserved" comes from an all-play record: every week, each team is compared
 * with every other team that played. Beating 9 of 11 other scores is worth
 * 9/11 of a win that week, whoever the real opponent was.
 */
export interface LuckTeam {
  teamId: string;
  teamName: string;
  games: number;
  wins: number;
  losses: number;
  ties: number;
  allPlayWins: number;
  allPlayLosses: number;
  allPlayTies: number;
  /** Wins earned by scoring alone. */
  expectedWins: number;
  /** Actual wins (ties count half) minus expected wins. */
  luck: number;
  pointsFor: number;
  pointsAgainst: number;
  weeksAboveMedian: number;
  closeWins: number;
  closeLosses: number;
  weeklyHighs: number;
}

export interface LuckReport {
  /** Sorted luckiest first. */
  teams: LuckTeam[];
  weeks: number[];
  lastWeek: number | null;
  averagePerWeek: number | null;
  averagePointsFor: number | null;
  luckiest: LuckTeam | null;
  unluckiest: LuckTeam | null;
  /** Best all-play record: the best team by scoring. */
  best: LuckTeam | null;
  mostWeeklyHighs: LuckTeam | null;
  toughestSchedule: LuckTeam | null;
}

/** Games decided by fewer points than this count as close. */
export const CLOSE_GAME_MARGIN = 10;

function isFinal(matchup: LeagueOverviewMatchup): boolean {
  const effective = matchup.effectiveFinalization;
  if (effective) {
    return effective.completionState === "COMPLETE" && effective.structurallyValid !== false && effective.sameSeason !== false;
  }
  return matchup.completionState === "COMPLETE";
}

interface Game { week: number; a: { teamId: string; score: number }; b: { teamId: string; score: number } }

function finishedGames(overview: LeagueOverview): Game[] {
  const known = new Set(overview.teams.map(team => team.id));
  const games: Game[] = [];
  for (const matchup of overview.matchups ?? []) {
    if (!isFinal(matchup) || matchup.participants.length !== 2) continue;
    const [a, b] = matchup.participants;
    if (!a?.teamId || !b?.teamId || a.teamId === b.teamId) continue;
    if (!known.has(a.teamId) || !known.has(b.teamId)) continue;
    if (a.score == null || b.score == null || !Number.isFinite(a.score) || !Number.isFinite(b.score)) continue;
    games.push({ week: matchup.week, a: { teamId: a.teamId, score: a.score }, b: { teamId: b.teamId, score: b.score } });
  }
  return games;
}

export function calculateLuck(overview: LeagueOverview): LuckReport {
  const games = finishedGames(overview);
  const teams = new Map<string, LuckTeam>();
  for (const team of overview.teams) {
    teams.set(team.id, {
      teamId: team.id, teamName: team.name, games: 0, wins: 0, losses: 0, ties: 0,
      allPlayWins: 0, allPlayLosses: 0, allPlayTies: 0, expectedWins: 0, luck: 0,
      pointsFor: 0, pointsAgainst: 0, weeksAboveMedian: 0, closeWins: 0, closeLosses: 0, weeklyHighs: 0,
    });
  }

  const byWeek = new Map<number, Game[]>();
  for (const game of games) byWeek.set(game.week, [...(byWeek.get(game.week) ?? []), game]);
  const weeks = [...byWeek.keys()].sort((x, y) => x - y);

  let totalPoints = 0;
  let totalScores = 0;
  for (const week of weeks) {
    const weekGames = byWeek.get(week)!;
    const scores = new Map<string, number>();
    for (const game of weekGames) {
      // A team listed twice in one week is bad data; skip the whole week
      // rather than guess which score is real.
      if (scores.has(game.a.teamId) || scores.has(game.b.teamId)) { scores.clear(); break; }
      scores.set(game.a.teamId, game.a.score);
      scores.set(game.b.teamId, game.b.score);
    }
    if (scores.size < 2) continue;

    const sorted = [...scores.values()].sort((x, y) => x - y);
    const mid = sorted.length / 2;
    const median = sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[Math.floor(mid)]!;
    const high = sorted[sorted.length - 1]!;

    for (const [teamId, score] of scores) {
      const row = teams.get(teamId)!;
      let beat = 0;
      let lost = 0;
      let tied = 0;
      for (const [otherId, other] of scores) {
        if (otherId === teamId) continue;
        if (score > other) beat++; else if (score < other) lost++; else tied++;
      }
      row.allPlayWins += beat;
      row.allPlayLosses += lost;
      row.allPlayTies += tied;
      row.expectedWins += (beat + tied / 2) / (scores.size - 1);
      if (score > median) row.weeksAboveMedian++;
      if (score === high) row.weeklyHighs++;
      totalPoints += score;
      totalScores++;
    }

    for (const game of weekGames) {
      for (const [mine, theirs] of [[game.a, game.b], [game.b, game.a]] as const) {
        const row = teams.get(mine.teamId)!;
        row.games++;
        row.pointsFor += mine.score;
        row.pointsAgainst += theirs.score;
        const close = Math.abs(mine.score - theirs.score) < CLOSE_GAME_MARGIN;
        if (mine.score > theirs.score) { row.wins++; if (close) row.closeWins++; }
        else if (mine.score < theirs.score) { row.losses++; if (close) row.closeLosses++; }
        else row.ties++;
      }
    }
  }

  const played = [...teams.values()].filter(team => team.games > 0);
  for (const team of played) team.luck = team.wins + team.ties / 2 - team.expectedWins;
  played.sort((x, y) => y.luck - x.luck || y.expectedWins - x.expectedWins || x.teamName.localeCompare(y.teamName));

  const top = <T,>(rows: LuckTeam[], value: (team: LuckTeam) => number): LuckTeam | null =>
    rows.length === 0 ? null : rows.reduce((best, team) => (value(team) > value(best) ? team : best));

  const mostHighs = top(played, team => team.weeklyHighs);
  return {
    teams: played,
    weeks,
    lastWeek: weeks.length ? weeks[weeks.length - 1]! : null,
    averagePerWeek: totalScores ? totalPoints / totalScores : null,
    averagePointsFor: played.length ? played.reduce((sum, team) => sum + team.pointsFor, 0) / played.length : null,
    luckiest: played[0] ?? null,
    unluckiest: played.length ? played[played.length - 1]! : null,
    best: top(played, team => team.expectedWins),
    mostWeeklyHighs: mostHighs && mostHighs.weeklyHighs > 0 ? mostHighs : null,
    toughestSchedule: top(played, team => team.pointsAgainst / team.games),
  };
}

export const formatLuck = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(1)}`;
export const formatRecord = (team: Pick<LuckTeam, "wins" | "losses" | "ties">) =>
  `${team.wins}-${team.losses}${team.ties ? `-${team.ties}` : ""}`;
export const formatAllPlay = (team: LuckTeam) =>
  `${team.allPlayWins}-${team.allPlayLosses}${team.allPlayTies ? `-${team.allPlayTies}` : ""}`;

/** One plain sentence explaining why a team's luck came out the way it did. */
export function luckReason(team: LuckTeam, report: LuckReport): string {
  const avgAgainst = team.pointsAgainst / team.games;
  const league = report.averagePerWeek ?? avgAgainst;
  const diff = avgAgainst - league;
  const parts: string[] = [];
  if (team.luck >= 0) {
    if (diff <= -4) parts.push(`Opponents averaged just ${avgAgainst.toFixed(1)} against them`);
    if (team.closeWins > team.closeLosses) parts.push(`${team.closeWins}-${team.closeLosses} in close games`);
    if (!parts.length) parts.push(`Scored like a ${team.expectedWins.toFixed(1)}-win team but has ${team.wins}`);
  } else {
    if (diff >= 4) parts.push(`Opponents averaged ${avgAgainst.toFixed(1)} against them`);
    if (team.closeLosses > team.closeWins) parts.push(`${team.closeWins}-${team.closeLosses} in close games`);
    if (!parts.length) parts.push(`Scored like a ${team.expectedWins.toFixed(1)}-win team but has only ${team.wins}`);
  }
  return `${parts.join(" and ")}.`;
}
