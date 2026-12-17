/**
 * A league week before it is played: each team's projected lineup and total, and each matchup's
 * win chance. Projections come from Sims when it has simulated the week, otherwise from Sleeper.
 */
import { getLeagueOverview } from "./leagueOverview";
import { sleeperJson } from "./leagueProviderNormalization";
import { loadSimsWeek, loadSleeperWeek, simsKey, simsLeaguePoints, sleeperLeaguePoints } from "./sharedNfl/projections";
import { leagueRules, leagueShape } from "./valuation/leagueValues";
import type { LeagueShape } from "./valuation/engine";

export interface PreviewPlayer { providerPlayerId: string; displayName: string | null; position: string | null; projected: number | null; starter: boolean }
export interface PreviewTeam { teamId: string; projected: number; players: PreviewPlayer[] }
export interface PreviewMatchup { teams: [PreviewTeam, PreviewTeam]; winChance: number | null }
export interface WeekPreview { week: number; source: "SIMS" | "SLEEPER" | null; matchups: PreviewMatchup[]; projections: Record<string, number> }

function phi(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const k = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * k - 1.453152027) * k) + 1.421413741) * k - 0.284496736) * k + 0.254829592) * k * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/**
 * Chance the first lineup outscores the second. Each player's week is treated as landing around his
 * projection with a spread of 45% of it (at least 3 points); the players' spreads combine into the team's.
 */
export function projectedWinChance(a: readonly number[], b: readonly number[]): number | null {
  if (!a.length || !b.length) return null;
  const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);
  const variance = (values: readonly number[]) => values.reduce((sum, value) => sum + Math.max(3, value * 0.45) ** 2, 0);
  const spread = Math.sqrt(variance(a) + variance(b));
  return spread > 0 ? phi((total(a) - total(b)) / spread) : 0.5;
}

/** The highest-projected lineup the league's settings allow. Returns the ids that start. */
export function projectedStarters(players: ReadonlyArray<{ providerPlayerId: string; position: string | null; projected: number | null }>, shape: LeagueShape): Set<string> {
  const pool = [...players].filter((player) => player.projected != null).sort((x, y) => (y.projected ?? 0) - (x.projected ?? 0));
  const picked = new Set<string>();
  const take = (count: number, positions: string[]) => {
    for (const player of pool) {
      if (count <= 0) break;
      if (picked.has(player.providerPlayerId) || !positions.includes(String(player.position ?? "").toUpperCase())) continue;
      picked.add(player.providerPlayerId); count -= 1;
    }
  };
  take(shape.qb, ["QB"]); take(shape.rb, ["RB"]); take(shape.wr, ["WR"]); take(shape.te, ["TE"]);
  take(shape.flex, ["RB", "WR", "TE"]); take(shape.superflex, ["QB", "RB", "WR", "TE"]);
  take(1, ["K"]); take(1, ["DEF", "DST"]);
  return picked;
}

export function buildWeekPreview(input: {
  week: number; source: WeekPreview["source"]; shape: LeagueShape;
  pairs: ReadonlyArray<readonly [string, string]>;
  rosters: ReadonlyMap<string, ReadonlyArray<{ providerPlayerId: string; displayName: string | null; position: string | null }>>;
  /** Starters already set for the week, when the platform has them. */
  setStarters?: ReadonlyMap<string, ReadonlySet<string>>;
  pointsOf: (player: { providerPlayerId: string; displayName: string | null; position: string | null }) => number | null;
}): WeekPreview {
  const projections: Record<string, number> = {};
  const team = (teamId: string): PreviewTeam => {
    const players = (input.rosters.get(teamId) ?? []).map((player) => {
      const projected = input.pointsOf(player);
      if (projected != null) projections[player.providerPlayerId] = projected;
      return { ...player, projected };
    });
    const set = input.setStarters?.get(teamId);
    const starters = set && set.size ? set : projectedStarters(players, input.shape);
    const withFlag = players.map((player) => ({ ...player, starter: starters.has(player.providerPlayerId) }))
      .sort((x, y) => Number(y.starter) - Number(x.starter) || (y.projected ?? -1) - (x.projected ?? -1));
    return { teamId, players: withFlag, projected: Math.round(withFlag.filter((player) => player.starter).reduce((sum, player) => sum + (player.projected ?? 0), 0) * 10) / 10 };
  };
  const matchups = input.pairs.map(([a, b]): PreviewMatchup => {
    const teams: [PreviewTeam, PreviewTeam] = [team(a), team(b)];
    const starting = (t: PreviewTeam) => t.players.filter((player) => player.starter && player.projected != null).map((player) => player.projected as number);
    return { teams, winChance: input.source ? projectedWinChance(starting(teams[0]), starting(teams[1])) : null };
  });
  return { week: input.week, source: input.source, matchups, projections };
}

type SleeperMatchupRow = { roster_id?: number | string; matchup_id?: number | string | null; starters?: unknown };

export async function getWeekPreview(userId: string, leagueId: string, week: number): Promise<WeekPreview> {
  const overview = await getLeagueOverview(userId, leagueId);
  const season = Number(overview.league.season);
  const rules = leagueRules(overview.league.settings);
  const shape = leagueShape(overview.league.settings);
  const rosters = new Map(overview.rosters.map((roster) => [roster.teamId, roster.players
    .filter((player) => player.providerPlayerId && !["IR", "TAXI"].includes(String(player.rosterStatus)))
    .map((player) => ({ providerPlayerId: String(player.providerPlayerId), displayName: player.displayName == null ? null : String(player.displayName), position: player.position == null ? null : String(player.position) }))]));

  // Pairings: the synced week when we have it, otherwise straight from Sleeper's schedule.
  const teamByProvider = new Map(overview.teams.map((team) => [String(team.providerTeamId ?? ""), team.id]));
  let pairs: Array<[string, string]> = overview.matchups.filter((matchup) => matchup.week === week && matchup.participants.length === 2 && matchup.participants.every((side) => side.teamId))
    .map((matchup) => [String(matchup.participants[0].teamId), String(matchup.participants[1].teamId)]);
  const setStarters = new Map<string, Set<string>>();
  if (!pairs.length && overview.league.provider === "sleeper") {
    try {
      const rows = await sleeperJson<SleeperMatchupRow[]>(`/league/${encodeURIComponent(String(overview.league.providerLeagueId))}/matchups/${week}`);
      const byMatchup = new Map<string, string[]>();
      for (const row of Array.isArray(rows) ? rows : []) {
        const teamId = teamByProvider.get(String(row.roster_id ?? ""));
        if (!teamId || row.matchup_id == null) continue;
        byMatchup.set(String(row.matchup_id), [...(byMatchup.get(String(row.matchup_id)) ?? []), teamId]);
      }
      pairs = [...byMatchup.values()].filter((ids) => ids.length === 2).map((ids) => [ids[0], ids[1]]);
    } catch { /* no schedule: an empty preview */ }
  }

  const sims = await loadSimsWeek(season, week);
  let source: WeekPreview["source"] = null;
  let pointsOf: (player: { providerPlayerId: string; displayName: string | null; position: string | null }) => number | null = () => null;
  if (sims.length) {
    source = "SIMS";
    const byKey = new Map(sims.map((player) => [simsKey(player.name, player.position), simsLeaguePoints(player, rules)]));
    pointsOf = (player) => (player.displayName ? byKey.get(simsKey(player.displayName, player.position)) ?? null : null);
  } else {
    const sleeper = await loadSleeperWeek(season, week);
    if (sleeper.length) {
      source = "SLEEPER";
      const byId = new Map(sleeper.map((projection) => [projection.playerId, projection]));
      pointsOf = (player) => { const projection = byId.get(player.providerPlayerId); return projection ? sleeperLeaguePoints(projection, rules, player.position) : null; };
    }
  }
  return buildWeekPreview({ week, source, shape, pairs, rosters, setStarters, pointsOf });
}
