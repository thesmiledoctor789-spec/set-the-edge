import type { LeagueOverview, LeagueOverviewRosterPlayer } from "@workspace/api-client-react";
import { playerValue } from "./LeaguePlayerValue";

export const VALUE_POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type ValuePosition = (typeof VALUE_POSITIONS)[number];
/** Chart colours by position: pink quarterbacks, teal backs, blue receivers, orange tight ends. */
export const POSITION_COLOR: Record<ValuePosition, string> = { QB: "#e8628f", RB: "#3fc3ae", WR: "#5ea9ee", TE: "#f0a55a" };
/** The same hues, lighter, for the second team in a comparison. */
export const POSITION_COLOR_LIGHT: Record<ValuePosition, string> = { QB: "#f5b3c9", RB: "#a5e3d9", WR: "#b4d6f7", TE: "#f8d4b0" };

type MatchupLike = { completionState?: string | null; effectiveFinalization?: { completionState?: string | null; structurallyValid?: boolean; sameSeason?: boolean } | null };
/** A matchup counts once the sync has judged it final. The raw state alone is not reliable. */
export function isFinalMatchup(matchup: MatchupLike): boolean {
  const effective = matchup.effectiveFinalization;
  return effective
    ? effective.completionState === "COMPLETE" && effective.structurallyValid !== false && effective.sameSeason !== false
    : matchup.completionState === "COMPLETE";
}

export interface TeamValue {
  teamId: string; name: string; manager: string | null;
  total: number; starters: number; bench: number;
  byPosition: Record<ValuePosition, number>;
  positionRank: Record<ValuePosition, number>;
  rank: number;
  players: Record<ValuePosition, LeagueOverviewRosterPlayer[]>;
}

type Slots = { qbSlots?: number | null; rbSlots?: number | null; wrSlots?: number | null; teSlots?: number | null; flexSlots?: number | null; superflex?: boolean | null };

/**
 * The most valuable lineup a roster can field under the league's settings: dedicated spots first,
 * then flex (RB, WR or TE), then a superflex spot. Returns the ids of the players who start.
 */
export function bestLineup(players: readonly LeagueOverviewRosterPlayer[], slots: Slots | null | undefined): Set<string> {
  const pool = players.filter((player) => !["IR", "TAXI"].includes(player.rosterStatus) && VALUE_POSITIONS.includes((player.position ?? "").toUpperCase() as ValuePosition))
    .sort((a, b) => (playerValue(b) ?? 0) - (playerValue(a) ?? 0));
  const picked = new Set<string>();
  const take = (count: number, positions: readonly string[]) => {
    for (const player of pool) {
      if (count <= 0) break;
      if (picked.has(player.id) || !positions.includes((player.position ?? "").toUpperCase())) continue;
      picked.add(player.id); count -= 1;
    }
  };
  const n = (value: number | null | undefined, fallback: number) => (typeof value === "number" && value >= 0 ? value : fallback);
  take(n(slots?.qbSlots, 1), ["QB"]); take(n(slots?.rbSlots, 2), ["RB"]); take(n(slots?.wrSlots, 2), ["WR"]); take(n(slots?.teSlots, 1), ["TE"]);
  take(n(slots?.flexSlots, 1), ["RB", "WR", "TE"]);
  if (slots?.superflex) take(1, ["QB", "RB", "WR", "TE"]);
  return picked;
}

const emptyNumbers = (): Record<ValuePosition, number> => ({ QB: 0, RB: 0, WR: 0, TE: 0 });

/** Every team's roster value, split by position and by starters and bench, ranked high to low. */
export function teamValues(overview: Pick<LeagueOverview, "rosters" | "teams"> & { league?: { settings?: Slots | null } }): TeamValue[] {
  const teams = overview.rosters.map((roster): TeamValue => {
    const team = overview.teams.find((candidate) => candidate.id === roster.teamId);
    const byPosition = emptyNumbers();
    const players: TeamValue["players"] = { QB: [], RB: [], WR: [], TE: [] };
    let starters = 0, bench = 0;
    const lineup = bestLineup(roster.players, overview.league?.settings);
    for (const player of roster.players) {
      const position = (player.position ?? "").toUpperCase() as ValuePosition;
      if (!VALUE_POSITIONS.includes(position)) continue;
      const value = playerValue(player) ?? 0;
      byPosition[position] += value;
      players[position].push(player);
      if (lineup.has(player.id)) starters += value; else bench += value;
    }
    for (const position of VALUE_POSITIONS) players[position].sort((a, b) => (playerValue(b) ?? 0) - (playerValue(a) ?? 0));
    return { teamId: roster.teamId, name: team?.name || "Unknown team", manager: team?.managerName ?? null, total: starters + bench, starters, bench, byPosition, positionRank: emptyNumbers(), rank: 0, players };
  });
  teams.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  teams.forEach((team, index) => { team.rank = index + 1; });
  for (const position of VALUE_POSITIONS) {
    [...teams].sort((a, b) => b.byPosition[position] - a.byPosition[position]).forEach((team, index) => { team.positionRank[position] = index + 1; });
  }
  return teams;
}

export interface WeekStanding { week: number; ranks: Record<string, number> }

/** Each team's place in the standings after every finished week (wins, then points for). */
export function standingsByWeek(overview: Pick<LeagueOverview, "matchups" | "teams">): WeekStanding[] {
  const weeks = new Map<number, Array<{ teamId: string; points: number; won: number }>>();
  for (const matchup of overview.matchups ?? []) {
    if (!isFinalMatchup(matchup)) continue;
    const sides = (matchup.participants ?? []).filter((side) => side.teamId).map((side) => ({ teamId: side.teamId as string, points: Number(side.score ?? side.points ?? 0) }));
    if (sides.length !== 2) continue;
    const [a, b] = sides;
    const list = weeks.get(matchup.week) ?? [];
    list.push({ ...a, won: a.points > b.points ? 1 : a.points === b.points ? 0.5 : 0 }, { ...b, won: b.points > a.points ? 1 : a.points === b.points ? 0.5 : 0 });
    weeks.set(matchup.week, list);
  }
  const totals = new Map(overview.teams.map((team) => [team.id, { wins: 0, points: 0 }]));
  const out: WeekStanding[] = [];
  for (const week of [...weeks.keys()].sort((a, b) => a - b)) {
    for (const result of weeks.get(week)!) {
      const total = totals.get(result.teamId) ?? { wins: 0, points: 0 };
      total.wins += result.won; total.points += result.points;
      totals.set(result.teamId, total);
    }
    const order = [...totals].sort((a, b) => b[1].wins - a[1].wins || b[1].points - a[1].points || a[0].localeCompare(b[0]));
    out.push({ week, ranks: Object.fromEntries(order.map(([teamId], index) => [teamId, index + 1])) });
  }
  return out;
}

/** Green for the best third of the league, red for the worst third. */
export function rankTone(rank: number, teams: number): "good" | "mid" | "bad" {
  if (rank <= Math.ceil(teams / 3)) return "good";
  return rank > teams - Math.ceil(teams / 3) ? "bad" : "mid";
}

export interface SwingGame { week: number; opponent: string; points: number; opponentPoints: number; leagueRank: number; teams: number; kind: "TOUGH_LOSS" | "LUCKY_WIN" }

/**
 * Games a team's result did not match its week: losses while scoring in the top half of the league,
 * and wins while scoring in the bottom half, in week order.
 */
export function swingGames(overview: Pick<LeagueOverview, "matchups" | "teams">, teamId: string): SwingGame[] {
  const byWeek = new Map<number, Array<{ teamId: string; points: number; opponentId: string; opponentPoints: number }>>();
  for (const matchup of overview.matchups ?? []) {
    if (!isFinalMatchup(matchup)) continue;
    const sides = (matchup.participants ?? []).filter((side) => side.teamId).map((side) => ({ teamId: side.teamId as string, points: Number(side.score ?? side.points ?? 0) }));
    if (sides.length !== 2) continue;
    const list = byWeek.get(matchup.week) ?? [];
    list.push({ ...sides[0], opponentId: sides[1].teamId, opponentPoints: sides[1].points }, { ...sides[1], opponentId: sides[0].teamId, opponentPoints: sides[0].points });
    byWeek.set(matchup.week, list);
  }
  const nameOf = (id: string) => overview.teams.find((team) => team.id === id)?.name ?? "Unknown team";
  const out: SwingGame[] = [];
  for (const [week, games] of byWeek) {
    const game = games.find((entry) => entry.teamId === teamId);
    if (!game || game.points === game.opponentPoints) continue;
    const leagueRank = games.filter((entry) => entry.points > game.points).length + 1;
    const topHalf = leagueRank <= games.length / 2;
    const won = game.points > game.opponentPoints;
    if (won === topHalf) continue;
    out.push({ week, opponent: nameOf(game.opponentId), points: game.points, opponentPoints: game.opponentPoints, leagueRank, teams: games.length, kind: won ? "LUCKY_WIN" : "TOUGH_LOSS" });
  }
  return out.sort((a, b) => a.week - b.week);
}

/** Standard normal cumulative distribution (Abramowitz and Stegun 7.1.26). */
function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const k = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * k - 1.453152027) * k) + 1.421413741) * k - 0.284496736) * k + 0.254829592) * k * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/**
 * Chance the first team outscores the second, from how each has scored in finished weeks before `week`.
 * Null until both teams have three finished games.
 */
export function winChance(overview: Pick<LeagueOverview, "matchups">, teamA: string, teamB: string, week: number): number | null {
  const scores = (teamId: string) => (overview.matchups ?? [])
    .filter((matchup) => isFinalMatchup(matchup) && matchup.week < week)
    .flatMap((matchup) => (matchup.participants ?? []).filter((side) => side.teamId === teamId).map((side) => Number(side.score ?? side.points ?? 0)));
  const stats = (values: number[]) => {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length - 1);
    return { mean, sd: Math.max(10, Math.sqrt(variance)) };
  };
  const [a, b] = [scores(teamA), scores(teamB)];
  if (a.length < 3 || b.length < 3) return null;
  const [sa, sb] = [stats(a), stats(b)];
  return phi((sa.mean - sb.mean) / Math.sqrt(sa.sd ** 2 + sb.sd ** 2));
}

/**
 * Power rankings after every finished week, with the same recipe as the live table: record 40%,
 * strength of the best starting lineup 30%, points scored 30%, each scaled between the league's
 * lowest and highest. Lineup strength uses that week's roster priced at the values on hand.
 */
export function powerRankingsByWeek(overview: Pick<LeagueOverview, "matchups" | "teams"> & { league?: { settings?: Slots | null } }): WeekStanding[] {
  const weeks = new Map<number, Array<{ teamId: string; points: number; won: number; strength: number }>>();
  for (const matchup of overview.matchups ?? []) {
    if (!isFinalMatchup(matchup)) continue;
    const sides = (matchup.participants ?? []).filter((side) => side.teamId);
    if (sides.length !== 2) continue;
    const scores = sides.map((side) => Number(side.score ?? side.points ?? 0));
    const list = weeks.get(matchup.week) ?? [];
    sides.forEach((side, index) => {
      const roster = (side.lineup ?? []).map((entry) => ({ ...entry, id: entry.providerPlayerId, rosterStatus: "BENCH", marketValueStatus: "UNAVAILABLE" })) as unknown as LeagueOverviewRosterPlayer[];
      const starters = bestLineup(roster, overview.league?.settings);
      const strength = roster.filter((player) => starters.has(player.id)).reduce((sum, player) => sum + (playerValue(player) ?? 0), 0);
      list.push({ teamId: side.teamId as string, points: scores[index], won: scores[index] > scores[1 - index] ? 1 : scores[index] === scores[1 - index] ? 0.5 : 0, strength });
    });
    weeks.set(matchup.week, list);
  }
  const totals = new Map(overview.teams.map((team) => [team.id, { wins: 0, games: 0, points: 0, strength: 0 }]));
  const scale = (values: number[]) => {
    const [min, max] = [Math.min(...values), Math.max(...values)];
    return (value: number) => (max === min ? 50 : ((value - min) / (max - min)) * 100);
  };
  const out: WeekStanding[] = [];
  for (const week of [...weeks.keys()].sort((a, b) => a - b)) {
    for (const result of weeks.get(week)!) {
      const total = totals.get(result.teamId) ?? { wins: 0, games: 0, points: 0, strength: 0 };
      total.wins += result.won; total.games += 1; total.points += result.points; total.strength = result.strength;
      totals.set(result.teamId, total);
    }
    const rows = [...totals].filter(([, total]) => total.games > 0);
    const record = scale(rows.map(([, total]) => total.wins / total.games));
    const points = scale(rows.map(([, total]) => total.points));
    const strength = scale(rows.map(([, total]) => total.strength));
    const order = rows.map(([teamId, total]) => [teamId, 0.4 * record(total.wins / total.games) + 0.3 * strength(total.strength) + 0.3 * points(total.points)] as const)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    out.push({ week, ranks: Object.fromEntries(order.map(([teamId], index) => [teamId, index + 1])) });
  }
  return out;
}
