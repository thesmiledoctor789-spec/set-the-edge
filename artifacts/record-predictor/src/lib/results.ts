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

export async function fetchFinalResults(now = Date.now()) {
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