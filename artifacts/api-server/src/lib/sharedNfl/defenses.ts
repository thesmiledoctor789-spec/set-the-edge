/**
 * Team defense outlook for a week: each defense's fantasy points per game, what its opponent
 * gives up to defenses per game, and the average of the two as a projection.
 *
 * Weekly defense scores come from Sleeper's stats feed (standard scoring). The schedule comes
 * from the shared nfl_games table.
 */
import { logger } from "../logger.js";
import { canonicalTeam } from "./teams.js";

export interface DefenseWeekScore { week: number; team: string; points: number }
export interface ScheduledGame { week: number; homeTeam: string; awayTeam: string; kickoff?: string | null }
export interface DefenseOutlook { team: string; opponent: string; home: boolean; kickoff: string | null; games: number; pointsPerGame: number; opponentAllows: number | null; projected: number }

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Read a week of defense stats. Accepts a list of rows or an object keyed by team. */
export function parseDefenseWeek(payload: unknown, week: number): DefenseWeekScore[] {
  const rows: Array<[string | null, Record<string, unknown>]> = Array.isArray(payload)
    ? payload.map((raw) => { const row = record(raw); return [String(row.team ?? row.player_id ?? ""), row]; })
    : Object.entries(record(payload)).map(([key, raw]) => [key, record(raw)]);
  const out: DefenseWeekScore[] = [];
  for (const [key, row] of rows) {
    const stats = Object.keys(record(row.stats)).length ? record(row.stats) : row;
    const points = Number(stats.pts_std ?? stats.pts_ppr ?? stats.pts_half_ppr);
    const team = canonicalTeam(String(row.team ?? key ?? ""));
    if (!team || !Number.isFinite(points)) continue;
    out.push({ week, team, points });
  }
  return out;
}

const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

/** Outlook for every defense playing in `week`, from scores in earlier weeks. Best projection first. */
export function defenseOutlook(scores: readonly DefenseWeekScore[], games: readonly ScheduledGame[], week: number): DefenseOutlook[] {
  const opponentIn = new Map<string, string>();
  for (const game of games) {
    opponentIn.set(`${game.week}|${game.homeTeam}`, game.awayTeam);
    opponentIn.set(`${game.week}|${game.awayTeam}`, game.homeTeam);
  }
  const scored = new Map<string, number[]>();
  const allowed = new Map<string, number[]>();
  for (const score of scores) {
    if (score.week >= week) continue;
    scored.set(score.team, [...(scored.get(score.team) ?? []), score.points]);
    const offense = opponentIn.get(`${score.week}|${score.team}`);
    if (offense) allowed.set(offense, [...(allowed.get(offense) ?? []), score.points]);
  }
  const out: DefenseOutlook[] = [];
  for (const game of games.filter((candidate) => candidate.week === week)) {
    for (const [team, opponent, home] of [[game.homeTeam, game.awayTeam, true], [game.awayTeam, game.homeTeam, false]] as const) {
      const own = scored.get(team) ?? [];
      const ppg = mean(own);
      if (ppg == null) continue;
      const allows = mean(allowed.get(opponent) ?? []);
      out.push({ team, opponent, home, kickoff: game.kickoff ?? null, games: own.length, pointsPerGame: round(ppg), opponentAllows: allows == null ? null : round(allows), projected: round(allows == null ? ppg : (ppg + allows) / 2) });
    }
  }
  return out.sort((a, b) => b.projected - a.projected || a.team.localeCompare(b.team));
}
const round = (value: number) => Math.round(value * 10) / 10;

type Fetcher = (url: string) => Promise<unknown>;
const fetchJson: Fetcher = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`Sleeper stats responded ${response.status}`);
  return response.json();
};

const cache = new Map<string, { at: number; rows: DefenseWeekScore[] }>();
let lastError: string | null = null;
export const defenseFeedError = (): string | null => lastError;

/** Defense scores for weeks 1 to `through`. Finished weeks are kept for a day; a failed week is skipped. */
export async function loadDefenseScores(season: number, through: number, fetcher: Fetcher = fetchJson): Promise<DefenseWeekScore[]> {
  const out: DefenseWeekScore[] = [];
  for (let week = 1; week <= through; week += 1) {
    const key = `${season}|${week}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 24 * 3_600_000 && hit.rows.length) { out.push(...hit.rows); continue; }
    try {
      const rows = parseDefenseWeek(await fetcher(`https://api.sleeper.app/stats/nfl/${season}/${week}?season_type=regular&position[]=DEF`), week);
      cache.set(key, { at: Date.now(), rows });
      out.push(...rows);
      lastError = rows.length ? null : "The stats feed returned no defenses.";
    } catch (err) {
      lastError = String((err as Error)?.message ?? err).slice(0, 160);
      logger.warn({ err, season, week }, "[shared-nfl] defense stats failed");
    }
  }
  return out;
}
