/**
 * Reads the NFL schedule and results from ESPN's public scoreboard and turns
 * each game into a shared `nfl_games` row. Parsing is separate from fetching
 * so it can be tested without the network.
 */
import type { InsertNflGame } from "@workspace/db";
import { canonicalTeam } from "./teams.js";

export type SeasonType = "pre" | "regular" | "post";
const ESPN_SEASON_TYPE: Record<SeasonType, number> = { pre: 1, regular: 2, post: 3 };
/** Regular season weeks 1–18; ESPN's postseason weeks are 1–5 (wild card … Super Bowl). */
export const WEEKS: Record<SeasonType, number[]> = {
  pre: [1, 2, 3, 4],
  regular: Array.from({ length: 18 }, (_, i) => i + 1),
  post: [1, 2, 3, 4, 5],
};

interface EspnCompetitor { homeAway?: string; score?: string; team?: { abbreviation?: string } }
interface EspnEvent {
  id?: string;
  date?: string;
  season?: { year?: number; type?: number };
  week?: { number?: number };
  competitions?: Array<{
    date?: string;
    status?: { type?: { completed?: boolean; state?: string; name?: string } };
    competitors?: EspnCompetitor[];
  }>;
}

function statusOf(type: { completed?: boolean; state?: string; name?: string } | undefined): InsertNflGame["status"] {
  const name = type?.name ?? "";
  if (name === "STATUS_POSTPONED") return "postponed";
  if (name === "STATUS_CANCELED") return "canceled";
  if (type?.completed && type.state === "post" && name === "STATUS_FINAL") return "final";
  if (type?.state === "in") return "in_progress";
  return "scheduled";
}

function score(value: string | undefined): number | null {
  if (value == null || value.trim() === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export function gameId(season: number, seasonType: SeasonType, week: number, away: string, home: string): string {
  return `${season}-${seasonType}-${week}-${away}@${home}`;
}

/**
 * Rows for one scoreboard payload. Events from another season, season type or
 * week are ignored rather than trusted, and so are events whose teams are not
 * two known NFL teams (the Pro Bowl, placeholders for undecided playoff slots).
 */
export function parseScoreboard(payload: unknown, season: number, seasonType: SeasonType, week: number): InsertNflGame[] {
  const events = (payload as { events?: EspnEvent[] } | null)?.events;
  if (!Array.isArray(events)) throw new Error("ESPN scoreboard payload has no events list");
  const rows: InsertNflGame[] = [];
  for (const event of events) {
    if (event.season?.year !== season || event.season?.type !== ESPN_SEASON_TYPE[seasonType]) continue;
    if (event.week?.number !== week) continue;
    const competition = event.competitions?.[0];
    const home = competition?.competitors?.find((c) => c.homeAway === "home");
    const away = competition?.competitors?.find((c) => c.homeAway === "away");
    const homeTeam = canonicalTeam(home?.team?.abbreviation);
    const awayTeam = canonicalTeam(away?.team?.abbreviation);
    if (!homeTeam || !awayTeam) continue;
    const status = statusOf(competition?.status?.type);
    const kickoffText = competition?.date ?? event.date;
    const kickoff = kickoffText && !Number.isNaN(Date.parse(kickoffText)) ? new Date(kickoffText) : null;
    const live = status === "final" || status === "in_progress";
    rows.push({
      id: gameId(season, seasonType, week, awayTeam, homeTeam),
      season,
      seasonType,
      week,
      kickoff,
      homeTeam,
      awayTeam,
      status,
      homeScore: live ? score(home?.score) : null,
      awayScore: live ? score(away?.score) : null,
      provider: "espn",
      providerEventId: event.id ?? null,
      updatedAt: new Date(),
    });
  }
  return rows;
}

export function scoreboardUrl(season: number, seasonType: SeasonType, week: number): string {
  return `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${season}&seasontype=${ESPN_SEASON_TYPE[seasonType]}&week=${week}&limit=1000`;
}

export async function fetchWeek(
  season: number,
  seasonType: SeasonType,
  week: number,
  fetcher: typeof fetch = fetch,
): Promise<InsertNflGame[]> {
  const response = await fetcher(scoreboardUrl(season, seasonType, week), {
    headers: { accept: "application/json", "user-agent": "Set the Edge schedule sync" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`ESPN scoreboard HTTP ${response.status} for ${season} ${seasonType} week ${week}`);
  return parseScoreboard(await response.json(), season, seasonType, week);
}

/** The NFL season a date belongs to: the season that starts in September runs through the following February. */
export function seasonForDate(now: Date = new Date()): number {
  return now.getUTCMonth() >= 2 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}
