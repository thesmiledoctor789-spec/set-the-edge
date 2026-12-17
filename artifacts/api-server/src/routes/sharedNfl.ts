/**
 * /api/shared/nfl — the suite's shared football data, read-only and public.
 *
 * One place for every tool to get the schedule, results, game lines and
 * player identities, so no tool has to call a provider (or keep its own
 * copy) for data another tool already has. Nothing here calls a provider:
 * the schedulers keep the tables fresh and these routes only read them.
 */
import { defenseFeedError, defenseOutlook, loadDefenseScores } from "../lib/sharedNfl/defenses.js";
import { Router, type IRouter } from "express";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  nflGamesTable,
  weeklyOddsLinesTable,
  canonicalPlayersTable,
  playerAliasesTable,
  playerProviderIdsTable,
} from "@workspace/db";
import { logger } from "../lib/logger.js";
import { normalizeAlias } from "../lib/playerIdentity.js";
import { seasonForDate } from "../lib/sharedNfl/espnSchedule.js";
import { refreshSeasonStatsIfEmpty, statsRefreshState } from "../lib/sharedNfl/playerStats.js";
import { canonicalTeam } from "../lib/sharedNfl/teams.js";

const router: IRouter = Router();

const SEASON_TYPES = new Set(["pre", "regular", "post"]);

function intParam(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n >= min && n <= max ? n : null;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// GET /api/shared/nfl/games?season=2026&seasonType=regular&week=15
// season defaults to the current season; seasonType and week are optional filters.
router.get("/games", async (req, res) => {
  const season = req.query.season === undefined ? seasonForDate() : intParam(req.query.season, 2000, 2100);
  const week = req.query.week === undefined ? undefined : intParam(req.query.week, 1, 30);
  const seasonType = req.query.seasonType === undefined ? undefined : String(req.query.seasonType);
  if (season === null || week === null || (seasonType !== undefined && !SEASON_TYPES.has(seasonType))) {
    res.status(400).json({ error: "Invalid season, seasonType or week" });
    return;
  }
  try {
    const filters = [eq(nflGamesTable.season, season)];
    if (seasonType) filters.push(eq(nflGamesTable.seasonType, seasonType));
    if (week !== undefined) filters.push(eq(nflGamesTable.week, week));
    const rows = await db
      .select()
      .from(nflGamesTable)
      .where(and(...filters))
      .orderBy(asc(nflGamesTable.kickoff), asc(nflGamesTable.id));
    const updatedAt = rows.reduce<Date | null>((latest, r) => (!latest || r.updatedAt > latest ? r.updatedAt : latest), null);
    res.set("Cache-Control", "public, max-age=60");
    res.json({
      season,
      updatedAt: updatedAt?.toISOString() ?? null,
      games: rows.map((r) => ({
        id: r.id,
        season: r.season,
        seasonType: r.seasonType,
        week: r.week,
        kickoff: r.kickoff?.toISOString() ?? null,
        homeTeam: r.homeTeam,
        awayTeam: r.awayTeam,
        status: r.status,
        homeScore: r.homeScore,
        awayScore: r.awayScore,
      })),
    });
  } catch (err) {
    logger.error({ err }, "[shared-nfl] failed to read games");
    res.status(503).json({ error: "Schedule is not available yet" });
  }
});

// GET /api/shared/nfl/lines?season=2026&week=15&weekType=regular
// Moneyline, spread and total for each game, per sportsbook, plus the median across books.
router.get("/lines", async (req, res) => {
  const season = req.query.season === undefined ? seasonForDate() : intParam(req.query.season, 2000, 2100);
  const week = intParam(req.query.week, 1, 30);
  const weekType = req.query.weekType === undefined ? "regular" : String(req.query.weekType);
  if (season === null || week === null || !SEASON_TYPES.has(weekType === "preseason" ? "pre" : weekType)) {
    res.status(400).json({ error: "A valid week is required (and optional season, weekType)" });
    return;
  }
  try {
    const rows = await db
      .select({
        eventId: weeklyOddsLinesTable.providerEventId,
        eventStart: weeklyOddsLinesTable.eventStart,
        homeTeam: weeklyOddsLinesTable.homeTeam,
        awayTeam: weeklyOddsLinesTable.awayTeam,
        marketKey: weeklyOddsLinesTable.marketKey,
        side: weeklyOddsLinesTable.side,
        sportsbook: weeklyOddsLinesTable.sportsbook,
        line: weeklyOddsLinesTable.line,
        odds: weeklyOddsLinesTable.odds,
        lastUpdated: weeklyOddsLinesTable.lastUpdated,
      })
      .from(weeklyOddsLinesTable)
      .where(
        and(
          eq(weeklyOddsLinesTable.season, season),
          eq(weeklyOddsLinesTable.week, week),
          eq(weeklyOddsLinesTable.weekType, weekType),
          eq(weeklyOddsLinesTable.marketClass, "game"),
          eq(weeklyOddsLinesTable.available, true),
          inArray(weeklyOddsLinesTable.marketKey, ["moneyline", "spread", "total"]),
        ),
      );

    type Book = Record<string, Record<string, { line: number | null; odds: number }>>;
    const games = new Map<string, { homeTeam: string; awayTeam: string; kickoff: string | null; updatedAt: Date; books: Record<string, Book> }>();
    for (const r of rows) {
      const home = canonicalTeam(r.homeTeam) ?? r.homeTeam;
      const away = canonicalTeam(r.awayTeam) ?? r.awayTeam;
      const key = `${away}@${home}`;
      const game = games.get(key) ?? { homeTeam: home, awayTeam: away, kickoff: r.eventStart?.toISOString() ?? null, updatedAt: r.lastUpdated, books: {} };
      if (r.lastUpdated > game.updatedAt) game.updatedAt = r.lastUpdated;
      const book = (game.books[r.sportsbook] ??= {});
      (book[r.marketKey] ??= {})[r.side] = { line: r.line, odds: r.odds };
      games.set(key, game);
    }

    res.set("Cache-Control", "public, max-age=60");
    res.json({
      season,
      week,
      weekType,
      games: [...games.values()]
        .sort((a, b) => (a.kickoff ?? "").localeCompare(b.kickoff ?? "") || a.homeTeam.localeCompare(b.homeTeam))
        .map((g) => {
          const books = Object.values(g.books);
          const pick = (market: string, side: string, field: "line" | "odds") =>
            books.map((b) => b[market]?.[side]?.[field]).filter((v): v is number => typeof v === "number");
          return {
            homeTeam: g.homeTeam,
            awayTeam: g.awayTeam,
            kickoff: g.kickoff,
            updatedAt: g.updatedAt.toISOString(),
            // Median across the books that have the market. homeSpread is negative when the home team is favored.
            consensus: {
              homeSpread: median(pick("spread", "home", "line")),
              total: median(pick("total", "over", "line")),
              homeMoneyline: median(pick("moneyline", "home", "odds")),
              awayMoneyline: median(pick("moneyline", "away", "odds")),
              books: books.length,
            },
            books: g.books,
          };
        }),
    });
  } catch (err) {
    logger.error({ err }, "[shared-nfl] failed to read lines");
    res.status(503).json({ error: "Lines are not available yet" });
  }
});

// GET /api/shared/nfl/players/resolve?name=Ja'Marr%20Chase
// Finds the suite's canonical player for a name as any tool or provider spells it,
// and returns every provider id known for that player.
router.get("/players/resolve", async (req, res) => {
  const name = typeof req.query.name === "string" ? req.query.name.trim() : "";
  if (name.length < 2 || name.length > 80) {
    res.status(400).json({ error: "name is required (2 to 80 characters)" });
    return;
  }
  const team = canonicalTeam(typeof req.query.team === "string" ? req.query.team : null);
  try {
    const normalized = normalizeAlias(name);
    const matches = await db
      .selectDistinct({
        id: canonicalPlayersTable.id,
        displayName: canonicalPlayersTable.displayName,
        position: canonicalPlayersTable.position,
        nflTeam: canonicalPlayersTable.nflTeam,
        isActive: canonicalPlayersTable.isActive,
      })
      .from(playerAliasesTable)
      .innerJoin(canonicalPlayersTable, eq(playerAliasesTable.canonicalPlayerId, canonicalPlayersTable.id))
      .where(eq(playerAliasesTable.normalizedAlias, normalized));
    const ids = matches.length
      ? await db
          .select({
            canonicalPlayerId: playerProviderIdsTable.canonicalPlayerId,
            provider: playerProviderIdsTable.provider,
            providerPlayerId: playerProviderIdsTable.providerPlayerId,
          })
          .from(playerProviderIdsTable)
          .where(and(inArray(playerProviderIdsTable.canonicalPlayerId, matches.map((m) => m.id)), eq(playerProviderIdsTable.isActive, true)))
      : [];
    const players = matches
      .map((m) => ({
        ...m,
        nflTeam: canonicalTeam(m.nflTeam) ?? m.nflTeam,
        providerIds: Object.fromEntries(ids.filter((i) => i.canonicalPlayerId === m.id).map((i) => [i.provider, i.providerPlayerId])),
      }))
      // A team hint narrows same-name players; it never hides the only match.
      .sort((a, b) => Number(b.nflTeam === team) - Number(a.nflTeam === team) || Number(b.isActive) - Number(a.isActive));
    res.set("Cache-Control", "public, max-age=300");
    res.json({ query: name, normalized, match: players.length === 1 || (team && players[0]?.nflTeam === team) ? players[0] : null, candidates: players });
  } catch (err) {
    logger.error({ err }, "[shared-nfl] failed to resolve player");
    res.status(503).json({ error: "Player lookup is not available yet" });
  }
});

// How many stat lines are stored and how the last pull went. Counts only, no player data.
// An empty store starts a pull, so opening this after a deploy is enough to fill it.
router.get("/player-stats/status", async (_req, res) => {
  let seasons: Array<{ season: number; players: number; updatedAt: Date }> = [];
  let tableReady = true;
  try {
    const result = await pool.query<{ season: number; players: string; updated_at: Date }>(
      "SELECT season, count(*) AS players, max(updated_at) AS updated_at FROM nfl_player_season_stats GROUP BY season ORDER BY season DESC LIMIT 3");
    seasons = result.rows.map((row) => ({ season: row.season, players: Number(row.players), updatedAt: row.updated_at }));
  } catch {
    tableReady = false;
  }
  if (!seasons.length) refreshSeasonStatsIfEmpty(seasonForDate());
  res.json({ tableReady, seasons, lastRefresh: statsRefreshState() });
});

// Team defense outlook for a week: points per game, what the opponent allows, and the average of the two.
let defenseCache: { key: string; at: number; body: unknown } | null = null;
router.get("/defenses", async (req, res): Promise<void> => {
  const season = intParam(req.query.season ?? seasonForDate(), 2000, 2100);
  const week = intParam(req.query.week, 1, 18);
  if (season === null || week === null) { res.status(400).json({ error: "Invalid season or week" }); return; }
  const key = `${season}|${week}`;
  if (defenseCache && defenseCache.key === key && Date.now() - defenseCache.at < 30 * 60_000) { res.json(defenseCache.body); return; }
  try {
    const games = await pool.query<{ week: number; home_team: string; away_team: string; kickoff: Date | null }>(
      "SELECT week, home_team, away_team, kickoff FROM nfl_games WHERE season = $1 AND season_type = 'regular' AND week <= $2", [season, week]);
    const schedule = games.rows.map((row) => ({ week: row.week, homeTeam: row.home_team, awayTeam: row.away_team, kickoff: row.kickoff ? new Date(row.kickoff).toISOString() : null }));
    const defenses = defenseOutlook(await loadDefenseScores(season, week - 1), schedule, week);
    const body = { season, week, defenses, unavailable: defenses.length ? null : defenseFeedError() ?? "No defense scores yet." };
    if (defenses.length) defenseCache = { key, at: Date.now(), body };
    res.json(body);
  } catch (err) {
    logger.error({ err }, "[shared-nfl] defenses failed");
    res.status(503).json({ error: "Defense outlook is unavailable" });
  }
});

export default router;
