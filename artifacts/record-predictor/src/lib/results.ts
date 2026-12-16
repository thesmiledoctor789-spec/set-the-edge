import { SCHEDULE, type ScheduledGame } from '../data/season2026';

export const SEASON_YEAR = Number(SCHEDULE[0].date.slice(0, 4));
export const TIE = 'TIE';
export interface FinalResult {
  winner: string;
  homeScore: number;
  awayScore: number;
}
export type FinalResults = Record<string, FinalResult>;

const abbreviation = (value: string) => ({ WSH: 'WSH', WAS: 'WSH', JAC: 'JAX', LA: 'LAR' }[value] ?? value);

/** ESPN IDs differ from the local g1… IDs. Never match across seasons or weeks. */
export function parseFinalResults(payload: unknown, week: number, schedule: ScheduledGame[] = SCHEDULE): FinalResults {
  const data = payload as {
    season?: { year?: number; type?: number };
    week?: { number?: number };
    events?: Array<{
      season?: { year?: number; type?: number };
      week?: { number?: number };
      competitions?: Array<{
        status?: { type?: { completed?: boolean; state?: string; name?: string } };
        competitors?: Array<{ homeAway?: string; score?: string; team?: { abbreviation?: string } }>;
      }>;
    }>;
  };
  if (!data || !Array.isArray(data.events) || data.season?.year !== SEASON_YEAR ||
      data.season?.type !== 2 || data.week?.number !== week) {
    throw new Error(`ESPN returned an invalid season/week for Week ${week}`);
  }
  const results: FinalResults = {};
  for (const event of data.events) {
    if (event.season?.year !== SEASON_YEAR || event.season.type !== 2 || event.week?.number !== week) continue;
    const competition = event.competitions?.[0];
    const status = competition?.status?.type;
    // Postponed/canceled/live games are not finals, even if a score is present.
    if (!status?.completed || status.state !== 'post' || status.name !== 'STATUS_FINAL') continue;
    const home = competition?.competitors?.find(c => c.homeAway === 'home');
    const away = competition?.competitors?.find(c => c.homeAway === 'away');
    if (!home?.team?.abbreviation || !away?.team?.abbreviation) continue;
    const homeAbbr = abbreviation(home.team.abbreviation);
    const awayAbbr = abbreviation(away.team.abbreviation);
    const matches = schedule.filter(g => g.week === week && g.home === homeAbbr && g.away === awayAbbr);
    if (matches.length !== 1) continue;
    if (home.score == null || away.score == null || home.score.trim() === '' || away.score.trim() === '') continue;
    const homeScore = Number(home.score);
    const awayScore = Number(away.score);
    if (![homeScore, awayScore].every(n => Number.isInteger(n) && n >= 0)) continue;
    results[matches[0].id] = { homeScore, awayScore, winner: homeScore === awayScore ? TIE : homeScore > awayScore ? homeAbbr : awayAbbr };
  }
  return results;
}

export function applyFinalResults(picks: Record<string, string>, results: FinalResults): Record<string, string> {
  return { ...picks, ...Object.fromEntries(Object.entries(results).map(([id, result]) => [id, result.winner])) };
}

/**
 * Finals from the suite's shared schedule (/api/shared/nfl/games). Same rules as
 * the ESPN parser: this season's regular season only, status final, and exactly
 * one scheduled game for that week and pair of teams.
 */
export function parseSharedResults(payload: unknown, schedule: ScheduledGame[] = SCHEDULE): FinalResults {
  const games = (payload as { games?: Array<{ season?: number; seasonType?: string; week?: number; homeTeam?: string; awayTeam?: string; status?: string; homeScore?: number | null; awayScore?: number | null }> } | null)?.games;
  if (!Array.isArray(games)) throw new Error('Shared schedule returned no games list');
  const results: FinalResults = {};
  for (const game of games) {
    if (game.season !== SEASON_YEAR || game.seasonType !== 'regular' || game.status !== 'final') continue;
    if (!game.homeTeam || !game.awayTeam || typeof game.week !== 'number') continue;
    const { homeScore, awayScore } = game;
    if (!Number.isInteger(homeScore) || !Number.isInteger(awayScore)) continue;
    const homeAbbr = abbreviation(game.homeTeam);
    const awayAbbr = abbreviation(game.awayTeam);
    const matches = schedule.filter(g => g.week === game.week && g.home === homeAbbr && g.away === awayAbbr);
    if (matches.length !== 1) continue;
    results[matches[0].id] = { homeScore: homeScore as number, awayScore: awayScore as number, winner: homeScore === awayScore ? TIE : (homeScore as number) > (awayScore as number) ? homeAbbr : awayAbbr };
  }
  return results;
}

/** One request to the suite's own schedule. Null when it has nothing yet, so the caller can fall back. */
async function fetchSharedResults(): Promise<FinalResults | null> {
  try {
    const response = await fetch(`/api/shared/nfl/games?season=${SEASON_YEAR}&seasonType=regular`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const payload = await response.json();
    if (!Array.isArray(payload?.games) || payload.games.length === 0) return null;
    return parseSharedResults(payload);
  } catch {
    return null;
  }
}

export async function fetchFinalResults(now = Date.now()) {
  // The shared schedule is the normal source. ESPN directly is the fallback for
  // a deployment whose shared table has not been filled yet.
  const shared = await fetchSharedResults();
  if (shared) return { results: shared, error: null };
  const weeks = [...new Set(SCHEDULE.filter(g => Date.parse(g.date) <= now).map(g => g.week))];
  const responses = await Promise.allSettled(weeks.map(async week => {
    const url = `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${SEASON_YEAR}&seasontype=2&week=${week}&limit=1000`;
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Week ${week}: ESPN HTTP ${response.status}`);
    return parseFinalResults(await response.json(), week);
  }));
  const results: FinalResults = {};
  const errors: string[] = [];
  responses.forEach((response, i) => {
    if (response.status === 'fulfilled') Object.assign(results, response.value);
    else errors.push(`Week ${weeks[i]} results unavailable`);
  });
  return { results, error: errors.length ? `${errors.join('; ')}. Unverified games remain projections; retrying automatically.` : null };
}