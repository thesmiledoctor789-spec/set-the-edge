/**
 * Keeps `nfl_games` current. One puller for the whole suite:
 *  - a full pass over the season when the table is empty, then twice a day
 *    (schedule changes and flexed kickoff times);
 *  - a quick pass every few minutes over only the weeks that have a game in
 *    progress or recently kicked off and not yet final.
 * A failed week is logged and retried on the next pass; it never blocks the others.
 */
import { refreshSeasonStats } from "./playerStats.js";
import { and, eq, gte, lte, ne, sql } from "drizzle-orm";
import { db, nflGamesTable, type InsertNflGame } from "@workspace/db";
import { logger } from "../logger.js";
import { fetchWeek, seasonForDate, WEEKS, type SeasonType } from "./espnSchedule.js";
import { ensureSharedNflSchema } from "./schema.js";

const FULL_INTERVAL_MS = 12 * 60 * 60 * 1000;
const LIVE_INTERVAL_MS = 5 * 60 * 1000;
const SEASON_TYPES: SeasonType[] = ["regular", "post"];

export async function upsertGames(rows: InsertNflGame[]): Promise<number> {
  if (!rows.length) return 0;
  await db
    .insert(nflGamesTable)
    .values(rows)
    .onConflictDoUpdate({
      target: nflGamesTable.id,
      set: {
        kickoff: sql`excluded.kickoff`,
        status: sql`excluded.status`,
        homeScore: sql`excluded.home_score`,
        awayScore: sql`excluded.away_score`,
        providerEventId: sql`excluded.provider_event_id`,
        updatedAt: sql`excluded.updated_at`,
      },
    });
  return rows.length;
}

export async function refreshWeeks(
  season: number,
  targets: Array<{ seasonType: SeasonType; week: number }>,
  fetcher: typeof fetch = fetch,
): Promise<{ games: number; failed: number }> {
  let games = 0;
  let failed = 0;
  for (const { seasonType, week } of targets) {
    try {
      games += await upsertGames(await fetchWeek(season, seasonType, week, fetcher));
    } catch (err) {
      failed += 1;
      logger.warn({ err, season, seasonType, week }, "[shared-nfl] week refresh failed");
    }
  }
  return { games, failed };
}

export function refreshSeason(season: number, fetcher: typeof fetch = fetch) {
  const targets = SEASON_TYPES.flatMap((seasonType) => WEEKS[seasonType].map((week) => ({ seasonType, week })));
  return refreshWeeks(season, targets, fetcher);
}

/** Weeks with a game that has kicked off (or is about to) and isn't final yet. */
export async function liveWeeks(now: Date = new Date()): Promise<Array<{ season: number; seasonType: SeasonType; week: number }>> {
  const from = new Date(now.getTime() - 36 * 60 * 60 * 1000);
  const to = new Date(now.getTime() + 15 * 60 * 1000);
  const rows = await db
    .selectDistinct({ season: nflGamesTable.season, seasonType: nflGamesTable.seasonType, week: nflGamesTable.week })
    .from(nflGamesTable)
    .where(and(gte(nflGamesTable.kickoff, from), lte(nflGamesTable.kickoff, to), ne(nflGamesTable.status, "final"), ne(nflGamesTable.status, "canceled")));
  return rows.map((r) => ({ ...r, seasonType: r.seasonType as SeasonType }));
}

let started = false;
let inFlight = false;

async function guarded(label: string, work: () => Promise<unknown>): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  try {
    if (!(await ensureSharedNflSchema())) return;
    const result = await work();
    logger.info({ label, result }, "[shared-nfl] refresh finished");
  } catch (err) {
    logger.error({ err, label }, "[shared-nfl] refresh failed");
  } finally {
    inFlight = false;
  }
}

export function startSharedNflScheduler(): void {
  if (started) return;
  started = true;
  if (process.env.SHARED_NFL_SYNC === "off") {
    logger.warn("[shared-nfl] SHARED_NFL_SYNC=off; schedule sync disabled");
    return;
  }
  const full = () => guarded("full", () => refreshSeason(seasonForDate()));
  const live = () =>
    guarded("live", async () => {
      const weeks = await liveWeeks();
      if (!weeks.length) return { games: 0, failed: 0, weeks: 0 };
      const bySeason = new Map<number, Array<{ seasonType: SeasonType; week: number }>>();
      for (const w of weeks) bySeason.set(w.season, [...(bySeason.get(w.season) ?? []), w]);
      let games = 0;
      let failed = 0;
      for (const [season, targets] of bySeason) {
        const r = await refreshWeeks(season, targets);
        games += r.games;
        failed += r.failed;
      }
      return { games, failed, weeks: weeks.length };
    });
  // Create the table right away so the read endpoints work before the first pull finishes.
  void ensureSharedNflSchema();
  setTimeout(() => void full(), 15_000);
  // Player stat lines move once a week; a daily pull is plenty.
  const stats = () => void refreshSeasonStats(seasonForDate()).catch((err) => logger.warn({ err }, "[shared-nfl] player season stats refresh failed"));
  setTimeout(stats, 45_000);
  setInterval(stats, 24 * 3_600_000).unref?.();
  setInterval(() => void full(), FULL_INTERVAL_MS).unref?.();
  setInterval(() => void live(), LIVE_INTERVAL_MS).unref?.();
  logger.info({ fullHours: FULL_INTERVAL_MS / 3_600_000, liveMinutes: LIVE_INTERVAL_MS / 60_000 }, "[shared-nfl] scheduler started");
}

export async function countGames(season: number): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(nflGamesTable).where(eq(nflGamesTable.season, season));
  return row?.n ?? 0;
}
