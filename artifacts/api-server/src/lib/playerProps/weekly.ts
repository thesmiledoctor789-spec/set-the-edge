// WEEKLY board (Milestone 2) core logic: NFL week detection + Tuesday rollover,
// server-side best-line selection (per the fixed contract), the board / props
// response builders (pure, from DB rows), and the transactional, mutex-aware
// refresh with honest status + adaptive/backoff diagnostics.
//
// SEASON SAFETY: this module reads/writes ONLY the weekly odds table (scope
// 'weekly'). It never touches the season-long lines table or any season-long
// logic. A weekly line can never enter a season projection/consensus/ranking.

import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  weeklyOddsLinesTable,
  weeklyOddsBudgetTable,
  weeklyOddsRefreshStateTable,
  type InsertWeeklyOddsLine,
} from "@workspace/db";
import { logger } from "../logger.js";
import {
  SEASON,
  NFL_2026_REGULAR_SEASON_START,
  NFL_2026_POSTSEASON_START,
  WEEKLY_ODDS_STALE_AFTER_HOURS,
  WEEKLY_ODDS_BACKOFF_BASE_MS,
  WEEKLY_ODDS_BACKOFF_MAX_MS,
  WEEKLY_ROLLOVER_WEEKDAY,
  WEEKLY_ROLLOVER_HOUR,
  WEEKLY_ODDS_WINDOW_LOOKBACK_DAYS,
  WEEKLY_ODDS_WINDOW_LOOKAHEAD_DAYS,
  WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET,
  WEEKLY_ODDS_PRECALL_ESTIMATE,
  WEEKLY_ODDS_MIN_EVENTS,
} from "./config.js";
import {
  fetchWeeklyEvents,
  fetchWeeklyUsage,
  parseWeeklyEvents,
  weeklyRequestLimits,
  WEEKLY_PROVIDER_NAME,
  type WeeklyLineRow,
  type WeeklyFetchWindow,
} from "./weeklyOddsProvider.js";
import type { SgoUsageSnapshot } from "./sportsGameOddsProvider.js";

// Transaction handle type, mirroring refresh.ts.
type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const WEEKLY_BOOK_KEYS = ["betmgm", "draftkings", "bet365", "fanduel"] as const;
export type WeeklyBookKey = (typeof WEEKLY_BOOK_KEYS)[number];

// ── Week type + label ────────────────────────────────────────────────────────
export type WeekType = "preseason" | "regular" | "post";

/** Classify a week type from an event start relative to the season boundaries. */
export function weekTypeForDate(start: Date): WeekType {
  const t = start.getTime();
  if (t < NFL_2026_REGULAR_SEASON_START.getTime()) return "preseason";
  if (t >= NFL_2026_POSTSEASON_START.getTime()) return "post";
  return "regular";
}

/**
 * Parse an SGO seasonWeek label ("Week 2", "Preseason Week 1", "Super Bowl") to
 * a numeric week where possible. Returns null when not a plain numbered week.
 */
export function parseWeekNumber(seasonWeekLabel: string | null): number | null {
  if (!seasonWeekLabel) return null;
  const m = seasonWeekLabel.match(/week\s*(\d+)/i);
  if (m) return Number(m[1]);
  return null;
}

/** Build the honest human display label for a week + type. */
export function weekLabel(week: number | null, weekType: WeekType): string | null {
  if (weekType === "preseason") {
    return week ? `Preseason Week ${week}` : "Preseason";
  }
  if (weekType === "post") {
    return week ? `Playoffs Week ${week}` : "Playoffs";
  }
  return week ? `Week ${week}` : null;
}

// ── Tuesday 2:00 AM America/Chicago rollover ─────────────────────────────────
//
// The active board stays on the current week until the Tuesday 02:00 CT
// boundary, then rolls to the next. We compute the boundary in Chicago local
// time (handling CST/CDT via Intl) without pulling in a TZ library.

/** Chicago-local wall-clock parts for an instant. */
function chicagoParts(d: Date): {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
} {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    hour12: false,
    weekday: "short",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(d).map((p) => [p.type, p.value]),
  );
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: weekdayMap[parts.weekday as string] ?? 0,
    // Intl can emit "24" for midnight in hour12:false; normalize to 0.
    hour: Number(parts.hour) % 24,
  };
}

/**
 * The instant of the most recent Tuesday 02:00 America/Chicago at or before
 * `now`. Everything from this boundary until the next one is "the current
 * betting week". Exposed for tests (rollover behavior).
 */
export function currentWeekBoundary(now: Date = new Date()): Date {
  // Walk back day-by-day (in Chicago local terms) to the most recent Tuesday,
  // then set 02:00 local. We find that local wall time by binary-searching the
  // UTC instant whose Chicago parts match — but a simple approach suffices:
  // step back in 1h increments from `now` until we hit a Tuesday with local
  // hour < 2 rolled to the Tuesday 02:00 boundary. To stay robust and cheap we
  // compute candidate boundaries for the last 8 days and pick the latest <= now.
  const p = chicagoParts(now);
  // Days since Tuesday in Chicago local time.
  let daysSinceTue = (p.weekday - WEEKLY_ROLLOVER_WEEKDAY + 7) % 7;
  // If it's Tuesday but before 02:00 local, the boundary is last week's Tuesday.
  if (daysSinceTue === 0 && p.hour < WEEKLY_ROLLOVER_HOUR) daysSinceTue = 7;
  // Target Chicago-local calendar day = today - daysSinceTue.
  const target = new Date(now);
  target.setUTCDate(target.getUTCDate() - daysSinceTue);
  const tp = chicagoParts(target);
  // Construct the UTC instant that reads as (tp.year-tp.month-tp.day 02:00 CT).
  return chicagoWallToUtc(tp.year, tp.month, tp.day, WEEKLY_ROLLOVER_HOUR);
}

/** Convert a Chicago wall-clock (Y-M-D H:00) to the corresponding UTC instant. */
function chicagoWallToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
): Date {
  // Chicago is UTC-6 (CST) or UTC-5 (CDT). Guess UTC-6, then correct using the
  // actual offset that Intl reports for that guessed instant.
  const guess = Date.UTC(year, month - 1, day, hour + 6, 0, 0);
  const gp = chicagoParts(new Date(guess));
  // If the guessed instant reads a different local hour, adjust by the delta.
  const localHour = gp.hour;
  const deltaHours = hour - localHour;
  return new Date(guess + deltaHours * 3_600_000);
}

/** Next boundary strictly after the current one. */
export function nextWeekBoundary(now: Date = new Date()): Date {
  const cur = currentWeekBoundary(now);
  // Add 7 days; recompute via Chicago wall time to stay DST-correct.
  const approx = new Date(cur.getTime() + 7 * 86_400_000);
  const p = chicagoParts(approx);
  return chicagoWallToUtc(p.year, p.month, p.day, WEEKLY_ROLLOVER_HOUR);
}

// ── Active-week determination from ingested rows ─────────────────────────────
export interface ActiveWeek {
  season: number;
  week: number | null;
  weekType: WeekType;
  weekLabel: string | null;
}

/**
 * Determine the ACTIVE betting week from ingested weekly rows. The active week
 * is the earliest (week, weekType) whose event window has NOT yet passed the
 * current Tuesday boundary — i.e. the soonest upcoming/ongoing slate. Upcoming
 * weeks may already be cached (ingested) but do not become active until their
 * games are the soonest ones after the boundary. Returns null when there is no
 * ingested data to determine a week from.
 */
export function determineActiveWeek(
  rows: { week: number | null; weekType: string; eventStart: Date | null }[],
  now: Date = new Date(),
): ActiveWeek | null {
  if (rows.length === 0) return null;
  const boundary = currentWeekBoundary(now);
  // Group by (weekType, week) with the earliest event start in each group.
  const groups = new Map<
    string,
    { week: number | null; weekType: WeekType; earliest: number; latest: number }
  >();
  for (const r of rows) {
    const wt = (r.weekType as WeekType) ?? "regular";
    const key = `${wt}|${r.week ?? "null"}`;
    const t = r.eventStart ? r.eventStart.getTime() : Number.POSITIVE_INFINITY;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { week: r.week, weekType: wt, earliest: t, latest: t });
    } else {
      g.earliest = Math.min(g.earliest, t);
      g.latest = Math.max(g.latest, t);
    }
  }
  const sorted = [...groups.values()].sort((a, b) => a.earliest - b.earliest);
  // Active week = the earliest group whose slate is still upcoming/ongoing
  // relative to the boundary (latest event >= boundary). If all groups are in
  // the past, fall back to the latest group (nothing newer ingested yet).
  const upcoming = sorted.filter((g) => g.latest >= boundary.getTime());
  const chosen = upcoming[0] ?? sorted[sorted.length - 1];
  return {
    season: SEASON,
    week: chosen.week,
    weekType: chosen.weekType,
    weekLabel: weekLabel(chosen.week, chosen.weekType),
  };
}

// ── Best-line selection (spec lines 213-242) ─────────────────────────────────
//
// Contract book entry shapes differ per market. We return the winning book key
// (our normalized key) or null when there is no clear dominant selection.

export interface MlBook {
  book: string;
  odds: number;
}
export interface LineBook {
  book: string;
  line: number;
  odds: number;
}

/**
 * Moneyline: the most favorable price for the bettor. Higher American odds are
 * always better on a single moneyline selection (+150 > +120 > -110 > -130).
 * Ties → null (no single dominant book).
 */
export function bestMoneyline(books: MlBook[]): string | null {
  if (books.length === 0) return null;
  let best = books[0];
  let tie = false;
  for (const b of books.slice(1)) {
    if (b.odds > best.odds) {
      best = b;
      tie = false;
    } else if (b.odds === best.odds) {
      tie = true;
    }
  }
  return tie ? null : best.book;
}

/** Compare American odds: returns true if `a` is a strictly better price than `b`. */
function oddsBetter(a: number, b: number): boolean {
  return a > b;
}

/**
 * Spread: account for BOTH point value and price. A better POINT value wins
 * outright (more points for the bettor on that side); on equal points, the
 * better PRICE wins. For a given side:
 *   - 'home'/'away' favorite side (negative points): fewer points laid is better
 *     → a LARGER (closer to 0 / positive) spread number is better for the bettor.
 *   - underdog side (positive points): MORE points is better → larger number.
 * In both cases a NUMERICALLY LARGER spread value is more favorable to the
 * bettor on that side. Ties on both points and price, or non-dominant mixes,
 * → null.
 */
export function bestSpread(books: LineBook[]): string | null {
  if (books.length === 0) return null;
  // Best point value = the maximum spread number (most points for the bettor).
  let bestLine = books[0].line;
  for (const b of books) if (b.line > bestLine) bestLine = b.line;
  const atBest = books.filter((b) => b.line === bestLine);
  if (atBest.length === 1) return atBest[0].book;
  // Tie on points → better price wins.
  let best = atBest[0];
  let tie = false;
  for (const b of atBest.slice(1)) {
    if (oddsBetter(b.odds, best.odds)) {
      best = b;
      tie = false;
    } else if (b.odds === best.odds) {
      tie = true;
    }
  }
  return tie ? null : best.book;
}

/**
 * Total OVER: the HIGHEST line is generally most favorable (per spec), and on a
 * tie of line, the better price wins. Never compares prices across different
 * lines simplistically. Ambiguous ties → null.
 */
export function bestTotalOver(books: LineBook[]): string | null {
  return bestByLineThenPrice(books, "highest");
}

/**
 * Total UNDER: the LOWEST line is generally most favorable; tie of line → better
 * price. Ambiguous ties → null.
 */
export function bestTotalUnder(books: LineBook[]): string | null {
  return bestByLineThenPrice(books, "lowest");
}

/** Player-prop OVER: highest line preferred (spec), tie → better price. */
export const bestPropOver = bestTotalOver;
/** Player-prop UNDER: lowest line preferred (spec), tie → better price. */
export const bestPropUnder = bestTotalUnder;

function bestByLineThenPrice(
  books: LineBook[],
  prefer: "highest" | "lowest",
): string | null {
  if (books.length === 0) return null;
  let bestLine = books[0].line;
  for (const b of books) {
    if (prefer === "highest" ? b.line > bestLine : b.line < bestLine) {
      bestLine = b.line;
    }
  }
  const atBest = books.filter((b) => b.line === bestLine);
  if (atBest.length === 1) return atBest[0].book;
  let best = atBest[0];
  let tie = false;
  for (const b of atBest.slice(1)) {
    if (oddsBetter(b.odds, best.odds)) {
      best = b;
      tie = false;
    } else if (b.odds === best.odds) {
      tie = true;
    }
  }
  return tie ? null : best.book;
}

// ── DB read helpers ──────────────────────────────────────────────────────────

export interface WeeklyDbRow {
  providerEventId: string;
  season: number;
  week: number | null;
  weekType: string;
  eventStart: Date | null;
  homeTeam: string;
  awayTeam: string;
  marketKey: string;
  marketClass: string;
  side: string;
  category: string;
  playerName: string | null;
  providerPlayerId: string;
  sportsbook: string;
  line: number | null;
  odds: number;
  available: boolean;
  lastUpdated: Date;
  fetchedAt: Date;
}

export async function readWeeklyRows(season: number): Promise<WeeklyDbRow[]> {
  return db
    .select({
      providerEventId: weeklyOddsLinesTable.providerEventId,
      season: weeklyOddsLinesTable.season,
      week: weeklyOddsLinesTable.week,
      weekType: weeklyOddsLinesTable.weekType,
      eventStart: weeklyOddsLinesTable.eventStart,
      homeTeam: weeklyOddsLinesTable.homeTeam,
      awayTeam: weeklyOddsLinesTable.awayTeam,
      marketKey: weeklyOddsLinesTable.marketKey,
      marketClass: weeklyOddsLinesTable.marketClass,
      side: weeklyOddsLinesTable.side,
      category: weeklyOddsLinesTable.category,
      playerName: weeklyOddsLinesTable.playerName,
      providerPlayerId: weeklyOddsLinesTable.providerPlayerId,
      sportsbook: weeklyOddsLinesTable.sportsbook,
      line: weeklyOddsLinesTable.line,
      odds: weeklyOddsLinesTable.odds,
      available: weeklyOddsLinesTable.available,
      lastUpdated: weeklyOddsLinesTable.lastUpdated,
      fetchedAt: weeklyOddsLinesTable.fetchedAt,
    })
    .from(weeklyOddsLinesTable)
    .where(eq(weeklyOddsLinesTable.season, season)) as Promise<WeeklyDbRow[]>;
}

// ── Board builder (pure, from DB rows) ───────────────────────────────────────

export type BoardStatus =
  | "live"
  | "stale"
  | "unavailable"
  | "rate_limited"
  | "budget_exhausted"
  | "error";

export interface BoardResponse {
  season: number;
  week: number | null;
  weekLabel: string | null;
  status: BoardStatus;
  lastSuccessfulUpdate: string | null;
  statusNote: string | null;
  books: { key: string; available: boolean; marketCount: number }[];
  eventCount: number;
  events: BoardEvent[];
}

export interface BoardEvent {
  eventId: string;
  startsAt: string | null;
  homeTeam: string;
  awayTeam: string;
  week: number | null;
  markets: {
    moneyline: BoardMarket | null;
    spread: BoardMarket | null;
    total: BoardMarket | null;
  };
  playerPropsAvailable: boolean;
}

export interface BoardMarket {
  sides: {
    side: string;
    // Each book entry carries `lastUpdated` (ISO, additive — Milestone 4): the
    // persisted fetched_at of that specific quote, so a parlay leg built from a
    // board selection can retain a per-book timestamp and show freshness/stale
    // warnings WITHOUT any new provider call.
    books: { book: string; line?: number; odds: number; lastUpdated: string }[];
    bestBook: string | null;
  }[];
}

/**
 * Build the /board response from DB rows for the ACTIVE week only. Status/note
 * are supplied by the caller (they depend on the last refresh outcome, not the
 * rows). Only rows for the active (weekType, week) are shown; other ingested
 * weeks are archived in-place (kept in DB, filtered out here).
 */
export function buildBoard(
  rows: WeeklyDbRow[],
  active: ActiveWeek | null,
  status: BoardStatus,
  lastSuccessfulUpdate: string | null,
  statusNote: string | null,
): BoardResponse {
  const bookMarketCount = new Map<string, number>();
  const activeRows = active
    ? rows.filter(
        (r) =>
          (r.week ?? null) === (active.week ?? null) &&
          r.weekType === active.weekType,
      )
    : [];

  // Per-event, per-market grouping.
  interface Ev {
    eventId: string;
    startsAt: Date | null;
    homeTeam: string;
    awayTeam: string;
    week: number | null;
    game: Map<string, Map<string, { book: string; line: number | null; odds: number; fetchedAt: Date }[]>>;
    hasPlayerProps: boolean;
  }
  const events = new Map<string, Ev>();

  for (const r of activeRows) {
    if (r.available === false) continue; // don't fabricate an unavailable line
    let ev = events.get(r.providerEventId);
    if (!ev) {
      ev = {
        eventId: r.providerEventId,
        startsAt: r.eventStart,
        homeTeam: r.homeTeam,
        awayTeam: r.awayTeam,
        week: r.week,
        game: new Map(),
        hasPlayerProps: false,
      };
      events.set(r.providerEventId, ev);
    }
    if (r.marketClass === "player_prop") {
      ev.hasPlayerProps = true;
      // count the book toward market coverage
      bookMarketCount.set(r.sportsbook, (bookMarketCount.get(r.sportsbook) ?? 0) + 1);
      continue;
    }
    // Game market.
    const m = ev.game.get(r.marketKey) ?? new Map();
    const sides = m.get(r.side) ?? [];
    sides.push({ book: r.sportsbook, line: r.line, odds: r.odds, fetchedAt: r.fetchedAt });
    m.set(r.side, sides);
    ev.game.set(r.marketKey, m);
    bookMarketCount.set(r.sportsbook, (bookMarketCount.get(r.sportsbook) ?? 0) + 1);
  }

  const eventsOut: BoardEvent[] = [...events.values()]
    .sort((a, b) => {
      const ta = a.startsAt ? a.startsAt.getTime() : Number.POSITIVE_INFINITY;
      const tb = b.startsAt ? b.startsAt.getTime() : Number.POSITIVE_INFINITY;
      return ta - tb;
    })
    .map((ev) => ({
      eventId: ev.eventId,
      startsAt: ev.startsAt ? ev.startsAt.toISOString() : null,
      homeTeam: ev.homeTeam,
      awayTeam: ev.awayTeam,
      week: ev.week,
      markets: {
        moneyline: buildGameMarket(ev.game.get("moneyline"), "moneyline"),
        spread: buildGameMarket(ev.game.get("spread"), "spread"),
        total: buildGameMarket(ev.game.get("total"), "total"),
      },
      playerPropsAvailable: ev.hasPlayerProps,
    }));

  const books = WEEKLY_BOOK_KEYS.map((key) => ({
    key,
    available: (bookMarketCount.get(key) ?? 0) > 0,
    marketCount: bookMarketCount.get(key) ?? 0,
  }));

  return {
    season: active?.season ?? SEASON,
    week: active?.week ?? null,
    weekLabel: active?.weekLabel ?? null,
    status,
    lastSuccessfulUpdate,
    statusNote,
    books,
    eventCount: eventsOut.length,
    events: eventsOut,
  };
}

function buildGameMarket(
  sideMap: Map<string, { book: string; line: number | null; odds: number; fetchedAt: Date }[]> | undefined,
  marketKey: "moneyline" | "spread" | "total",
): BoardMarket | null {
  if (!sideMap || sideMap.size === 0) return null;
  const order =
    marketKey === "total" ? ["over", "under"] : ["away", "home"];
  const sides = order
    .filter((s) => sideMap.has(s))
    .map((side) => {
      const books = sideMap.get(side)!;
      const outBooks = books
        .slice()
        .sort((a, b) => a.book.localeCompare(b.book))
        .map((b) =>
          marketKey === "moneyline"
            ? { book: b.book, odds: b.odds, lastUpdated: new Date(b.fetchedAt).toISOString() }
            : { book: b.book, line: b.line ?? 0, odds: b.odds, lastUpdated: new Date(b.fetchedAt).toISOString() },
        );
      let bestBook: string | null = null;
      if (marketKey === "moneyline") {
        bestBook = bestMoneyline(books.map((b) => ({ book: b.book, odds: b.odds })));
      } else if (marketKey === "spread") {
        bestBook = bestSpread(
          books.map((b) => ({ book: b.book, line: b.line ?? 0, odds: b.odds })),
        );
      } else {
        const lb = books.map((b) => ({ book: b.book, line: b.line ?? 0, odds: b.odds }));
        bestBook = side === "over" ? bestTotalOver(lb) : bestTotalUnder(lb);
      }
      return { side, books: outBooks, bestBook };
    });
  return sides.length > 0 ? { sides } : null;
}

// ── Props builder (pure, from DB rows for one event) ─────────────────────────

export interface PropsResponse {
  eventId: string;
  homeTeam: string;
  awayTeam: string;
  startsAt: string | null;
  lastSuccessfulUpdate: string | null;
  players: PropsPlayer[];
}
export interface PropsPlayer {
  playerName: string;
  playerId: string | null;
  category: string;
  markets: {
    marketKey: string;
    label: string;
    sides: {
      side: string;
      // `lastUpdated` (ISO) is additive (Milestone 4): the persisted fetched_at
      // of that book's quote, threaded through so a prop parlay leg keeps a
      // per-book timestamp with no new provider call.
      books: { book: string; line: number | null; odds: number; lastUpdated: string }[];
      bestBook: string | null;
    }[];
  }[];
}

export const MARKET_LABELS: Record<string, string> = {
  passYds: "Passing Yards",
  passTds: "Passing TDs",
  passInts: "Interceptions",
  passAtt: "Pass Attempts",
  passComp: "Completions",
  rushAtt: "Rush Attempts",
  rushYds: "Rushing Yards",
  rushTds: "Rushing TDs",
  receptions: "Receptions",
  recTargets: "Targets",
  recYds: "Receiving Yards",
  recTds: "Receiving TDs",
};

export function buildEventProps(
  rows: WeeklyDbRow[],
  eventId: string,
  lastSuccessfulUpdate: string | null,
): PropsResponse | null {
  const evRows = rows.filter((r) => r.providerEventId === eventId);
  if (evRows.length === 0) return null;
  const meta = evRows[0];
  const propRows = evRows.filter((r) => r.marketClass === "player_prop" && r.available !== false);

  // player -> market -> side -> books
  interface P {
    playerName: string;
    playerId: string | null;
    category: string;
    markets: Map<string, Map<string, { book: string; line: number | null; odds: number; fetchedAt: Date }[]>>;
  }
  const players = new Map<string, P>();
  for (const r of propRows) {
    const pid = r.providerPlayerId || r.playerName || "unknown";
    let p = players.get(pid);
    if (!p) {
      p = {
        playerName: r.playerName ?? pid,
        playerId: r.providerPlayerId || null,
        category: r.category,
        markets: new Map(),
      };
      players.set(pid, p);
    }
    const m = p.markets.get(r.marketKey) ?? new Map();
    const sides = m.get(r.side) ?? [];
    sides.push({ book: r.sportsbook, line: r.line, odds: r.odds, fetchedAt: r.fetchedAt });
    m.set(r.side, sides);
    p.markets.set(r.marketKey, m);
  }

  const playersOut: PropsPlayer[] = [...players.values()]
    .sort((a, b) => a.playerName.localeCompare(b.playerName))
    .map((p) => ({
      playerName: p.playerName,
      playerId: p.playerId,
      category: p.category,
      markets: [...p.markets.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([marketKey, sideMap]) => ({
          marketKey,
          label: MARKET_LABELS[marketKey] ?? marketKey,
          sides: ["over", "under"]
            .filter((s) => sideMap.has(s))
            .map((side) => {
              const books = sideMap.get(side)!;
              const outBooks = books
                .slice()
                .sort((a, b) => a.book.localeCompare(b.book))
                .map((b) => ({ book: b.book, line: b.line, odds: b.odds, lastUpdated: new Date(b.fetchedAt).toISOString() }));
              const lb = books.map((b) => ({ book: b.book, line: b.line ?? 0, odds: b.odds }));
              const bestBook = side === "over" ? bestPropOver(lb) : bestPropUnder(lb);
              return { side, books: outBooks, bestBook };
            }),
        })),
    }));

  return {
    eventId,
    homeTeam: meta.homeTeam,
    awayTeam: meta.awayTeam,
    startsAt: meta.eventStart ? meta.eventStart.toISOString() : null,
    lastSuccessfulUpdate,
    players: playersOut,
  };
}

// ── Refresh diagnostics + status ─────────────────────────────────────────────

export interface WeeklyDiagnostics {
  providerName: string;
  status:
    | "idle"
    | "success"
    | "fetch_failed"
    | "rate_limited"
    | "error"
    | "budget_exhausted"
     | "implausible_response"
     | "no_markets";
  lastAttemptedAt: string | null;
  lastSuccessAt: string | null;
  statusNote: string | null;
  eventsIngested: number;
  rowsAccepted: number;
  staleRowsRemoved: number;
  booksAvailable: string[];
  marketsIngested: string[];
  otherBooksSeen: Record<string, number>;
  rejectedByReason: Record<string, number>;
  apiErrors: string[];
  rateLimited: boolean;
  consecutiveFailures: number;
  nextEligibleAt: string | null; // backoff gate
  entityCostEstimate: number; // approximate SGO entities consumed this run
  rateLimit: {
    tier: string | null;
    monthlyEntitiesUsed: number | null;
    monthlyEntitiesMax: number | null;
  };
  // Monthly admission budget (persisted ledger) — hard bound on entity usage.
  budget: {
    monthKey: string;
    monthlyEntityBudget: number;
    estimatedEntitiesUsed: number;
    runCount: number;
    lastCallEstimate: number;
    windowStartsAfter: string | null;
    windowStartsBefore: string | null;
    note: string | null;
  };
  detectedWeek: { week: number | null; weekType: string; weekLabel: string | null } | null;
}

const weeklyDiag: WeeklyDiagnostics = {
  providerName: WEEKLY_PROVIDER_NAME,
  status: "idle",
  lastAttemptedAt: null,
  lastSuccessAt: null,
  statusNote: null,
  eventsIngested: 0,
  rowsAccepted: 0,
  staleRowsRemoved: 0,
  booksAvailable: [],
  marketsIngested: [],
  otherBooksSeen: {},
  rejectedByReason: {},
  apiErrors: [],
  rateLimited: false,
  consecutiveFailures: 0,
  nextEligibleAt: null,
  entityCostEstimate: 0,
  rateLimit: { tier: null, monthlyEntitiesUsed: null, monthlyEntitiesMax: null },
  budget: {
    monthKey: "",
    monthlyEntityBudget: WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET,
    estimatedEntitiesUsed: 0,
    runCount: 0,
    lastCallEstimate: 0,
    windowStartsAfter: null,
    windowStartsBefore: null,
    note: null,
  },
  detectedWeek: null,
};

export function getWeeklyDiagnostics(): WeeklyDiagnostics {
  return {
    ...weeklyDiag,
    booksAvailable: [...weeklyDiag.booksAvailable],
    marketsIngested: [...weeklyDiag.marketsIngested],
    otherBooksSeen: { ...weeklyDiag.otherBooksSeen },
    rejectedByReason: { ...weeklyDiag.rejectedByReason },
    apiErrors: [...weeklyDiag.apiErrors],
    rateLimit: { ...weeklyDiag.rateLimit },
    budget: { ...weeklyDiag.budget },
    detectedWeek: weeklyDiag.detectedWeek ? { ...weeklyDiag.detectedWeek } : null,
  };
}

interface PersistedRefreshState {
  status: WeeklyDiagnostics["status"];
  lastAttemptedAt: Date | null;
  lastSuccessAt: Date | null;
  statusNote: string | null;
  consecutiveFailures: number;
  nextEligibleAt: Date | null;
  detectedSeason: number | null;
  detectedWeek: number | null;
  detectedWeekType: string | null;
  detectedWeekLabel: string | null;
}

async function readRefreshState(): Promise<PersistedRefreshState | null> {
  const [row] = await db
    .select({
      status: weeklyOddsRefreshStateTable.status,
      lastAttemptedAt: weeklyOddsRefreshStateTable.lastAttemptedAt,
      lastSuccessAt: weeklyOddsRefreshStateTable.lastSuccessAt,
      statusNote: weeklyOddsRefreshStateTable.statusNote,
      consecutiveFailures: weeklyOddsRefreshStateTable.consecutiveFailures,
      nextEligibleAt: weeklyOddsRefreshStateTable.nextEligibleAt,
      detectedSeason: weeklyOddsRefreshStateTable.detectedSeason,
      detectedWeek: weeklyOddsRefreshStateTable.detectedWeek,
      detectedWeekType: weeklyOddsRefreshStateTable.detectedWeekType,
      detectedWeekLabel: weeklyOddsRefreshStateTable.detectedWeekLabel,
    })
    .from(weeklyOddsRefreshStateTable)
    .where(eq(weeklyOddsRefreshStateTable.key, "weekly"));
  return (row as PersistedRefreshState | undefined) ?? null;
}

function hydrateDiagnostics(state: PersistedRefreshState | null): void {
  if (!state) return;
  weeklyDiag.status = state.status;
  weeklyDiag.lastAttemptedAt = state.lastAttemptedAt?.toISOString() ?? null;
  weeklyDiag.lastSuccessAt = state.lastSuccessAt?.toISOString() ?? null;
  weeklyDiag.statusNote = state.statusNote;
  weeklyDiag.consecutiveFailures = state.consecutiveFailures;
  weeklyDiag.nextEligibleAt = state.nextEligibleAt?.toISOString() ?? null;
  weeklyDiag.rateLimited = state.status === "rate_limited";
  weeklyDiag.detectedWeek = state.detectedWeekType
    ? {
        week: state.detectedWeek,
        weekType: state.detectedWeekType,
        weekLabel: state.detectedWeekLabel,
      }
    : null;
}

interface RefreshStateWrite {
  status: WeeklyDiagnostics["status"];
  attemptedAt: Date;
  statusNote: string | null;
  consecutiveFailures: number;
  nextEligibleAt: Date | null;
  lastSuccessAt?: Date | null;
  detectedWeek?: ActiveWeek | null;
}

async function persistRefreshState(
  input: RefreshStateWrite,
  tx?: DbTx,
): Promise<void> {
  const executor = tx ?? db;
  const detected = input.detectedWeek;
  const values = {
    key: "weekly",
    status: input.status,
    lastAttemptedAt: input.attemptedAt,
    lastSuccessAt: input.lastSuccessAt ?? null,
    statusNote: input.statusNote,
    consecutiveFailures: input.consecutiveFailures,
    nextEligibleAt: input.nextEligibleAt,
    detectedSeason: detected?.season ?? null,
    detectedWeek: detected?.week ?? null,
    detectedWeekType: detected?.weekType ?? null,
    detectedWeekLabel: detected?.weekLabel ?? null,
    updatedAt: new Date(),
  };
  await executor
    .insert(weeklyOddsRefreshStateTable)
    .values(values)
    .onConflictDoUpdate({
      target: weeklyOddsRefreshStateTable.key,
      set: {
        status: input.status,
        lastAttemptedAt: input.attemptedAt,
        lastSuccessAt:
          input.lastSuccessAt === undefined
            ? sql`${weeklyOddsRefreshStateTable.lastSuccessAt}`
            : input.lastSuccessAt,
        statusNote: input.statusNote,
        consecutiveFailures: input.consecutiveFailures,
        nextEligibleAt: input.nextEligibleAt,
        detectedSeason:
          input.detectedWeek === undefined
            ? sql`${weeklyOddsRefreshStateTable.detectedSeason}`
            : (detected?.season ?? null),
        detectedWeek:
          input.detectedWeek === undefined
            ? sql`${weeklyOddsRefreshStateTable.detectedWeek}`
            : (detected?.week ?? null),
        detectedWeekType:
          input.detectedWeek === undefined
            ? sql`${weeklyOddsRefreshStateTable.detectedWeekType}`
            : (detected?.weekType ?? null),
        detectedWeekLabel:
          input.detectedWeek === undefined
            ? sql`${weeklyOddsRefreshStateTable.detectedWeekLabel}`
            : (detected?.weekLabel ?? null),
        updatedAt: new Date(),
      },
    });
}

/** Exponential backoff delay for N consecutive failures. */
export function backoffMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 0;
  const ms = WEEKLY_ODDS_BACKOFF_BASE_MS * 2 ** (consecutiveFailures - 1);
  return Math.min(ms, WEEKLY_ODDS_BACKOFF_MAX_MS);
}

// ── Board status (public) ────────────────────────────────────────────────────

/** Age of the newest weekly row in hours, or null when empty. */
export async function weeklyDatasetAgeHours(season = SEASON): Promise<number | null> {
  const [row] = await db
    .select({ newest: sql<Date | null>`max(${weeklyOddsLinesTable.lastUpdated})` })
    .from(weeklyOddsLinesTable)
    .where(eq(weeklyOddsLinesTable.season, season));
  if (!row?.newest) return null;
  return (Date.now() - new Date(row.newest).getTime()) / 3_600_000;
}

/**
 * Compute the public board status honestly, driven by PERSISTED data so a
 * process restart never demotes fresh rows to 'stale'. Liveness is derived
 * from the age of the newest persisted row (its fetched_at), NOT from
 * in-memory refresh state. 'rate_limited'/'error' are only surfaced when the
 * current in-memory refresh outcome says so (they are transient conditions).
 *
 * @param ageHours age of the newest persisted row in hours (from fetched_at),
 *   or null when there are no rows.
 */
export function computeBoardStatus(
  diag: WeeklyDiagnostics,
  ageHours: number | null,
  hasRows: boolean,
): { status: BoardStatus; note: string | null } {
  if (!hasRows) {
    if (diag.rateLimited)
      return {
        status: "rate_limited",
        note: "SportsGameOdds rate limit reached; the weekly board will resume after backoff. No cached games yet.",
      };
    if (diag.status === "fetch_failed" || diag.status === "error")
      return {
        status: "error",
        note: "The weekly odds provider is temporarily unavailable and no games have been cached yet.",
      };
    if (diag.status === "budget_exhausted")
      return {
        status: "budget_exhausted",
        note:
          diag.statusNote ??
          "The monthly SportsGameOdds allowance is exhausted. Updates resume next month.",
      };
    return {
      status: "unavailable",
      note:
        diag.statusNote ??
        "No weekly NFL games are posted yet. Season-long data remains available on the Season Long tab.",
    };
  }
  if (diag.rateLimited)
    return {
      status: "rate_limited",
      note: "SportsGameOdds rate limit reached; showing the last cached lines. Updates resume after backoff.",
    };
  if (diag.status === "budget_exhausted")
    return {
      status: "budget_exhausted",
      note:
        diag.statusNote ??
        "The monthly SportsGameOdds allowance is exhausted; showing the last cached lines.",
    };
  if (
    diag.status === "fetch_failed" ||
    diag.status === "error" ||
    diag.status === "implausible_response"
  )
    return {
      status: "error",
      note:
        diag.statusNote ??
        "The weekly odds provider refresh failed; showing the last cached lines.",
    };
  if (diag.status === "no_markets")
    return {
      status: "unavailable",
      note:
        diag.statusNote ??
        "No current NFL markets are posted. The last valid snapshot remains cached.",
    };
  if (ageHours !== null && ageHours > WEEKLY_ODDS_STALE_AFTER_HOURS) {
    return {
      status: "stale",
      note: `Showing cached lines from ~${Math.round(ageHours)}h ago; the last provider refresh did not update them.`,
    };
  }
  // Rows exist and are within the freshness window: the persisted data is the
  // source of truth, so the board is live regardless of in-memory state.
  return { status: "live", note: null };
}

// ── Public read APIs (serve from DB/cache only) ──────────────────────────────

/**
 * Newest persisted refresh time (max fetched_at) as an ISO string, or null.
 * This is the honest "last successful update" and survives process restarts.
 */
export function persistedLastSuccessfulUpdate(rows: WeeklyDbRow[]): string | null {
  if (rows.length === 0) return null;
  let newest = 0;
  for (const r of rows) {
    const t = new Date(r.fetchedAt).getTime();
    if (t > newest) newest = t;
  }
  return newest > 0 ? new Date(newest).toISOString() : null;
}

/** Age of the newest persisted row in hours (from fetched_at), or null. */
export function persistedAgeHours(rows: WeeklyDbRow[], now = Date.now()): number | null {
  const last = persistedLastSuccessfulUpdate(rows);
  return last === null ? null : (now - new Date(last).getTime()) / 3_600_000;
}

export async function getBoard(season = SEASON): Promise<BoardResponse> {
  const rows = await readWeeklyRows(season);
  const persistedState = await readRefreshState();
  hydrateDiagnostics(persistedState);
  const active =
    persistedState?.status === "no_markets" ? null : determineActiveWeek(rows);
  // Derive freshness + last-successful-update from PERSISTED data (fetched_at),
  // so a cold process serves 'live' for data that was committed pre-restart.
  const ageHours = persistedAgeHours(rows);
  const lastSuccessfulUpdate =
    persistedState?.lastSuccessAt?.toISOString() ??
    persistedLastSuccessfulUpdate(rows);
  const { status, note } = computeBoardStatus(weeklyDiag, ageHours, rows.length > 0);
  return buildBoard(rows, active, status, lastSuccessfulUpdate, note);
}

export async function getEventProps(
  eventId: string,
  season = SEASON,
): Promise<PropsResponse | null> {
  const rows = await readWeeklyRows(season);
  return buildEventProps(rows, eventId, persistedLastSuccessfulUpdate(rows));
}

// ── Refresh (transactional; serialized by the shared scheduler mutex) ────────

/** Map a parsed weekly row to a DB insert row. */
function toInsertRow(r: WeeklyLineRow): InsertWeeklyOddsLine {
  const eventStart = r.eventStart;
  const weekType = eventStart ? weekTypeForDate(eventStart) : "regular";
  const week = parseWeekNumber(r.seasonWeekLabel);
  return {
    providerEventId: r.providerEventId,
    league: "NFL",
    season: SEASON,
    week,
    weekType,
    eventStart,
    homeTeam: r.homeTeam,
    awayTeam: r.awayTeam,
    marketKey: r.marketKey,
    marketScope: "weekly",
    marketClass: r.marketClass,
    side: r.side,
    playerName: r.playerName,
    providerPlayerId: r.providerPlayerId,
    category: r.category,
    sportsbook: r.sportsbook,
    line: r.line,
    odds: r.odds,
    available: r.available,
    lastUpdated: r.lastUpdated,
  };
}

// Postgres bind-parameter limit is 65535; each row binds ~20 params, and a
// single INSERT..ON CONFLICT statement cannot touch the same conflict target
// row twice. So we DEDUPE by the unique key and CHUNK.  Selection is
// deterministic (never last-write-wins), which keeps retries and provider row
// order from changing the persisted quote.
const WEEKLY_UPSERT_CHUNK = 500;

/** Dedupe insert rows by the unique-index tuple, independent of input order. */
export function dedupeWeeklyRows(rows: InsertWeeklyOddsLine[]): InsertWeeklyOddsLine[] {
  const byKey = new Map<string, InsertWeeklyOddsLine>();
  for (const r of rows) {
    const key = [
      r.providerEventId,
      r.marketKey,
      r.side,
      r.providerPlayerId ?? "",
      r.sportsbook,
    ].join("\u0001");
    const previous = byKey.get(key);
    if (!previous) {
      byKey.set(key, r);
      continue;
    }
    const sameQuote =
      previous.line === r.line &&
      previous.odds === r.odds &&
      previous.playerName === r.playerName &&
      previous.providerPlayerId === r.providerPlayerId &&
      previous.marketClass === r.marketClass;
    if (!sameQuote) {
      throw new Error(`conflicting weekly rows for unique key ${key}`);
    }
    const previousTime = new Date(previous.lastUpdated).getTime();
    const currentTime = new Date(r.lastUpdated).getTime();
    if (currentTime > previousTime) byKey.set(key, r);
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, row]) => row);
}

async function upsertWeeklyTx(tx: DbTx, rows: InsertWeeklyOddsLine[]): Promise<void> {
  const deduped = dedupeWeeklyRows(rows);
  for (let i = 0; i < deduped.length; i += WEEKLY_UPSERT_CHUNK) {
    const chunk = deduped.slice(i, i + WEEKLY_UPSERT_CHUNK);
    await tx
      .insert(weeklyOddsLinesTable)
      .values(chunk)
      .onConflictDoUpdate({
        target: [
          weeklyOddsLinesTable.providerEventId,
          weeklyOddsLinesTable.marketKey,
          weeklyOddsLinesTable.side,
          weeklyOddsLinesTable.providerPlayerId,
          weeklyOddsLinesTable.sportsbook,
        ],
        set: {
          league: sql`excluded.league`,
          season: sql`excluded.season`,
          week: sql`excluded.week`,
          weekType: sql`excluded.week_type`,
          eventStart: sql`excluded.event_start`,
          homeTeam: sql`excluded.home_team`,
          awayTeam: sql`excluded.away_team`,
          marketScope: sql`excluded.market_scope`,
          marketClass: sql`excluded.market_class`,
          playerName: sql`excluded.player_name`,
          category: sql`excluded.category`,
          line: sql`excluded.line`,
          odds: sql`excluded.odds`,
          available: sql`excluded.available`,
          lastUpdated: sql`excluded.last_updated`,
          fetchedAt: sql`now()`,
        },
      });
  }
}

// ── Monthly admission budget (persisted ledger) ──────────────────────────────

/** UTC calendar-month key, e.g. "2026-08". */
export function monthKeyFor(now: Date): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export interface BudgetRow {
  monthKey: string;
  estimatedEntities: number;
  runCount: number;
  lastUsageObserved: number | null;
}

/** Read (or synthesize) the current month's budget ledger row. */
async function readBudget(monthKey: string): Promise<BudgetRow> {
  const [row] = await db
    .select({
      monthKey: weeklyOddsBudgetTable.monthKey,
      estimatedEntities: weeklyOddsBudgetTable.estimatedEntities,
      runCount: weeklyOddsBudgetTable.runCount,
      lastUsageObserved: weeklyOddsBudgetTable.lastUsageObserved,
    })
    .from(weeklyOddsBudgetTable)
    .where(eq(weeklyOddsBudgetTable.monthKey, monthKey));
  return row ?? { monthKey, estimatedEntities: 0, runCount: 0, lastUsageObserved: null };
}

/**
 * Pure admission decision: does (already-used + this run's estimate) fit under
 * the configured monthly budget? Exposed for tests.
 */
export function budgetAdmits(
  used: number,
  estimate: number,
  budget = WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET,
): boolean {
  return used + estimate <= budget;
}

/**
 * Prefer the provider's authoritative account-wide month usage when present.
 * It includes the season-long pipeline too, so enforcing the 1,800 ceiling on
 * it is conservative and preserves the reserved 700-entity headroom.
 */
export function budgetUsageForAdmission(ledger: BudgetRow): number {
  return ledger.lastUsageObserved ?? ledger.estimatedEntities;
}

/**
 * Reconcile a completed provider call. A post-call usage snapshot supersedes
 * stale estimates; without one, reserve the conservative fallback cost.
 */
export function reconciledBudgetUsage(
  ledger: BudgetRow,
  postCallUsage: number | null,
  fallbackCharge: number,
): number {
  if (postCallUsage !== null && Number.isFinite(postCallUsage)) {
    return Math.max(0, postCallUsage);
  }
  return Math.max(0, budgetUsageForAdmission(ledger) + fallbackCharge);
}

/** Persist the absolute reconciled usage after an admitted provider call. */
async function chargeBudget(
  monthKey: string,
  reconciledUsage: number,
  usageObserved: number | null,
): Promise<void> {
  await db
    .insert(weeklyOddsBudgetTable)
    .values({
      monthKey,
      estimatedEntities: reconciledUsage,
      runCount: 1,
      lastUsageObserved: usageObserved,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: weeklyOddsBudgetTable.monthKey,
      set: {
        estimatedEntities: reconciledUsage,
        runCount: sql`${weeklyOddsBudgetTable.runCount} + 1`,
        lastUsageObserved: usageObserved ?? sql`${weeklyOddsBudgetTable.lastUsageObserved}`,
        updatedAt: new Date(),
      },
    });
}

/** Reconcile the ledger to a current account-wide usage observation pre-call. */
async function observeBudgetUsage(
  monthKey: string,
  usageObserved: number,
): Promise<void> {
  await db
    .insert(weeklyOddsBudgetTable)
    .values({
      monthKey,
      estimatedEntities: usageObserved,
      runCount: 0,
      lastUsageObserved: usageObserved,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: weeklyOddsBudgetTable.monthKey,
      set: {
        estimatedEntities: usageObserved,
        lastUsageObserved: usageObserved,
        updatedAt: new Date(),
      },
    });
}

// ── Provider query window (active + next week only) ──────────────────────────

/** Build the [startsAfter, startsBefore] window around `now` (entity-cost guard). */
export function buildFetchWindow(now: Date): WeeklyFetchWindow {
  const startsAfter = new Date(
    now.getTime() - WEEKLY_ODDS_WINDOW_LOOKBACK_DAYS * 86_400_000,
  ).toISOString();
  const startsBefore = new Date(
    now.getTime() + WEEKLY_ODDS_WINDOW_LOOKAHEAD_DAYS * 86_400_000,
  ).toISOString();
  return { startsAfter, startsBefore };
}

/**
 * Run one weekly refresh. Guardrails (in order):
 *   1. Backoff gate (no call inside a backoff window).
 *   2. ENFORCED monthly admission budget (no call if the persisted ledger +
 *      this run's estimate would exceed WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET).
 *   3. WINDOWED provider query (active + next week only, never the whole slate).
 *   4. ALL-OR-NOTHING + transactional: ANY apiError/rate-limit ⇒ no commit.
 *   5. SANITY FLOOR: an empty / implausibly-small parse ⇒ no commit, no cleanup.
 *   6. PER-EVENT-SCOPED cleanup: stale rows are deleted ONLY for event ids
 *      present in this run — archived/previous weeks and events missed by the
 *      page cap are preserved (retention).
 *
 * Serialize via the shared scheduler mutex (the caller enqueues this) so weekly
 * / BP / SGO-season refreshes never interleave. Only touches weekly tables.
 */
export interface WeeklyRefreshResult {
  committed: boolean;
  rows: number;
  status: WeeklyDiagnostics["status"] | "backoff";
}

export async function refreshWeeklyOdds(
  now: Date = new Date(),
): Promise<WeeklyRefreshResult> {
  const startedAt = now;
  const persistedState = await readRefreshState();
  hydrateDiagnostics(persistedState);
  weeklyDiag.lastAttemptedAt = startedAt.toISOString();
  weeklyDiag.apiErrors = [];
  weeklyDiag.rateLimited = false;

  // Backoff gate: if we're inside a backoff window, skip without a provider call.
  if (weeklyDiag.nextEligibleAt && new Date(weeklyDiag.nextEligibleAt).getTime() > startedAt.getTime()) {
    await persistRefreshState({
      status: weeklyDiag.status,
      attemptedAt: startedAt,
      statusNote: weeklyDiag.statusNote,
      consecutiveFailures: weeklyDiag.consecutiveFailures,
      nextEligibleAt: new Date(weeklyDiag.nextEligibleAt),
    });
    logger.info(
      { nextEligibleAt: weeklyDiag.nextEligibleAt },
      "[weekly-odds] inside backoff window; skipping refresh",
    );
    return { committed: false, rows: 0, status: "backoff" };
  }

  // ── ENFORCED monthly admission budget (before any BILLABLE provider call) ─
  const monthKey = monthKeyFor(startedAt);
  let ledger = await readBudget(monthKey);
  // Reserve the request's enforced event-entity maximum, not the obsolete
  // fixed 450 estimate. Defaults are 2 pages × 50 events = 100 entities.
  const estimate = weeklyRequestLimits().maxEventEntities;
  // This usage endpoint does not consume entities. Reading it under the shared
  // advisory lock captures season-long SGO usage that occurred after the prior
  // weekly run, closing the stale-ledger reserve gap.
  const currentUsage = await fetchWeeklyUsage();
  const currentUsageValue = currentUsage?.monthlyEntitiesUsed;
  if (currentUsageValue === null || currentUsageValue === undefined) {
    weeklyDiag.status = "fetch_failed";
    weeklyDiag.apiErrors = ["account usage preflight unavailable"];
    weeklyDiag.statusNote =
      "SportsGameOdds usage could not be verified, so the refresh was safely skipped to protect the monthly reserve.";
    await registerFailure(startedAt);
    return { committed: false, rows: 0, status: "fetch_failed" };
  }
  await observeBudgetUsage(monthKey, currentUsageValue);
  ledger = {
    ...ledger,
    estimatedEntities: currentUsageValue,
    lastUsageObserved: currentUsageValue,
  };
  const budgetUsed = budgetUsageForAdmission(ledger);
  weeklyDiag.budget.monthKey = monthKey;
  weeklyDiag.budget.monthlyEntityBudget = WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET;
  weeklyDiag.budget.estimatedEntitiesUsed = budgetUsed;
  weeklyDiag.budget.runCount = ledger.runCount;
  weeklyDiag.budget.lastCallEstimate = estimate;
  if (!budgetAdmits(budgetUsed, estimate)) {
    weeklyDiag.status = "budget_exhausted";
    weeklyDiag.statusNote =
      `Monthly SportsGameOdds allowance reached (${budgetUsed}/${WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET}). ` +
      "Showing the last cached lines; automatic updates resume next month.";
    weeklyDiag.budget.note =
      `Monthly SGO entity budget reached (${budgetUsed}/${WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET}). ` +
      `Skipping the refresh to protect the shared API key; cached lines are served. Resets next month.`;
    await persistRefreshState({
      status: weeklyDiag.status,
      attemptedAt: startedAt,
      statusNote: weeklyDiag.statusNote,
      consecutiveFailures: weeklyDiag.consecutiveFailures,
      nextEligibleAt: null,
    });
    logger.warn(
      { monthKey, used: budgetUsed, budget: WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET },
      "[weekly-odds] monthly budget exhausted; skipping billable events request",
    );
    return { committed: false, rows: 0, status: "budget_exhausted" };
  }
  weeklyDiag.budget.note = null;
  weeklyDiag.statusNote = null;

  // ── Windowed provider query (active + next week only) ──────────────────────
  const window = buildFetchWindow(startedAt);
  weeklyDiag.budget.windowStartsAfter = window.startsAfter;
  weeklyDiag.budget.windowStartsBefore = window.startsBefore;

  let fetched: Awaited<ReturnType<typeof fetchWeeklyEvents>>;
  try {
    fetched = await fetchWeeklyEvents(window);
  } catch (err) {
    weeklyDiag.status = "error";
    weeklyDiag.apiErrors = [String((err as Error)?.message ?? err)];
    weeklyDiag.statusNote =
      "The weekly odds provider could not be reached; showing the last cached lines.";
    await registerFailure(startedAt);
    return { committed: false, rows: 0, status: "error" };
  }

  weeklyDiag.rateLimit = {
    tier: fetched.usage?.tier ?? null,
    monthlyEntitiesUsed: fetched.usage?.monthlyEntitiesUsed ?? null,
    monthlyEntitiesMax: fetched.usage?.monthlyEntitiesMax ?? null,
  };
  weeklyDiag.entityCostEstimate = fetched.objectsReturned;
  weeklyDiag.apiErrors = fetched.apiErrors;
  weeklyDiag.rateLimited = fetched.rateLimited;

  // A real provider call was made and returned. Unless it was purely
  // rate-limited (HTTP 429 → request rejected, no entities billed), CHARGE the
  // monthly ledger now — before we know the parse outcome — so entity
  // consumption is always bounded, even on a partial/implausible response.
  // Prefer the authoritative POST-CALL account usage when available; otherwise
  // add the larger of the pre-call reservation and objects-returned estimate.
  const usedNow = fetched.usage?.monthlyEntitiesUsed ?? null;
  if (!fetched.rateLimited) {
    const fallbackCharge = Math.max(
      estimate,
      Math.min(fetched.objectsReturned, WEEKLY_ODDS_MONTHLY_ENTITY_BUDGET),
    );
    const reconciledUsage = reconciledBudgetUsage(
      ledger,
      usedNow,
      fallbackCharge,
    );
    await chargeBudget(monthKey, reconciledUsage, usedNow);
    const postLedger = await readBudget(monthKey);
    weeklyDiag.budget.estimatedEntitiesUsed =
      budgetUsageForAdmission(postLedger);
    weeklyDiag.budget.runCount = postLedger.runCount;
    weeklyDiag.budget.lastCallEstimate =
      Math.max(0, reconciledUsage - budgetUsed);
  }

  // ALL-OR-NOTHING: any provider error/rate limit ⇒ no commit, preserve data.
  if (fetched.apiErrors.length > 0 || fetched.rateLimited) {
    weeklyDiag.status = fetched.rateLimited ? "rate_limited" : "fetch_failed";
    weeklyDiag.statusNote = fetched.rateLimited
      ? "SportsGameOdds rate limited the refresh; showing the last cached lines until backoff ends."
      : "The weekly odds provider refresh failed; showing the last cached lines.";
    await registerFailure(startedAt);
    logger.warn(
      { apiErrors: fetched.apiErrors, rateLimited: fetched.rateLimited },
      "[weekly-odds] refresh failed/rate-limited; keeping cached dataset",
    );
    return { committed: false, rows: 0, status: weeklyDiag.status };
  }

  const parsed = parseWeeklyEvents(fetched.events);
  weeklyDiag.eventsIngested = parsed.eventsParsed;
  weeklyDiag.booksAvailable = [...parsed.booksDetected];
  weeklyDiag.marketsIngested = [...parsed.marketsDetected];
  weeklyDiag.otherBooksSeen = parsed.otherBooksSeen;
  weeklyDiag.rejectedByReason = parsed.rejectedByReason;

  let insertRows: InsertWeeklyOddsLine[];
  try {
    insertRows = dedupeWeeklyRows(parsed.rows.map(toInsertRow));
  } catch (err) {
    weeklyDiag.status = "implausible_response";
    weeklyDiag.apiErrors = [
      ...weeklyDiag.apiErrors,
      `conflicting weekly rows: ${String((err as Error)?.message ?? err)}`,
    ];
    weeklyDiag.statusNote =
      "SportsGameOdds returned conflicting main lines; showing the last valid cached lines.";
    await registerFailure(startedAt);
    return { committed: false, rows: 0, status: "implausible_response" };
  }

  // A clean empty result means there are currently no posted NFL markets. Keep
  // the last valid snapshot in storage, but surface an honest empty board.
  if (fetched.events.length === 0 && parsed.eventsParsed === 0) {
    weeklyDiag.status = "no_markets";
    weeklyDiag.statusNote =
      "No current NFL markets are posted. Automatic refreshes will keep checking.";
    weeklyDiag.consecutiveFailures = 0;
    weeklyDiag.nextEligibleAt = null;
    weeklyDiag.detectedWeek = null;
    await persistRefreshState({
      status: weeklyDiag.status,
      attemptedAt: startedAt,
      statusNote: weeklyDiag.statusNote,
      consecutiveFailures: 0,
      nextEligibleAt: null,
      detectedWeek: null,
    });
    return { committed: false, rows: 0, status: "no_markets" };
  }

  // ── SANITY FLOOR: reject an empty / implausibly-small "successful" response.
  // A clean-but-empty (or partial) parse MUST NOT commit — otherwise the
  // per-event cleanup below could wipe a valid snapshot. Preserve prior rows.
  if (parsed.eventsParsed < WEEKLY_ODDS_MIN_EVENTS || insertRows.length === 0) {
    weeklyDiag.status = "implausible_response";
    weeklyDiag.apiErrors = [
      ...weeklyDiag.apiErrors,
      `implausible response: ${parsed.eventsParsed} event(s), ${insertRows.length} row(s) (< floor ${WEEKLY_ODDS_MIN_EVENTS}); no commit`,
    ];
    weeklyDiag.statusNote =
      "SportsGameOdds returned an incomplete weekly snapshot; showing the last valid cached lines.";
    await registerFailure(startedAt);
    logger.warn(
      { eventsParsed: parsed.eventsParsed, rows: insertRows.length, floor: WEEKLY_ODDS_MIN_EVENTS },
      "[weekly-odds] implausible/empty response; keeping cached dataset",
    );
    return { committed: false, rows: 0, status: "implausible_response" };
  }

  // Determine + record the detected active week from the freshly parsed rows.
  const active = determineActiveWeek(
    insertRows.map((r) => ({
      week: r.week ?? null,
      weekType: r.weekType ?? "regular",
      eventStart: r.eventStart ?? null,
    })),
    now,
  );
  weeklyDiag.detectedWeek = active
    ? { week: active.week, weekType: active.weekType, weekLabel: active.weekLabel }
    : null;

  // Event ids actually present in THIS run (the refreshed window).
  const fetchedEventIds = [...new Set(insertRows.map((r) => r.providerEventId))];

  // Transactional commit: upsert + PER-EVENT-SCOPED stale cleanup.
  try {
    let staleRemoved = 0;
    await db.transaction(async (tx) => {
      await upsertWeeklyTx(tx, insertRows);
      // PER-EVENT-SCOPED cleanup: within ONLY the events we just refreshed,
      // delete rows whose fetched_at predates this run (odds/books that
      // disappeared for those events). Rows for events NOT in this run —
      // archived/previous weeks and events omitted by the page cap — are left
      // untouched (retention). Never a blanket per-season delete.
      const del = (await tx
        .delete(weeklyOddsLinesTable)
        .where(
          and(
            eq(weeklyOddsLinesTable.season, SEASON),
            inArray(weeklyOddsLinesTable.providerEventId, fetchedEventIds),
            sql`${weeklyOddsLinesTable.fetchedAt} < ${startedAt}`,
          ),
        )) as unknown as { rowCount?: number };
      staleRemoved = del?.rowCount ?? 0;
      await persistRefreshState(
        {
          status: "success",
          attemptedAt: startedAt,
          lastSuccessAt: new Date(),
          statusNote: null,
          consecutiveFailures: 0,
          nextEligibleAt: null,
          detectedWeek: active,
        },
        tx,
      );
    });
    weeklyDiag.staleRowsRemoved = staleRemoved;
  } catch (err) {
    weeklyDiag.status = "error";
    weeklyDiag.apiErrors = [
      ...weeklyDiag.apiErrors,
      `commit failed: ${String((err as Error)?.message ?? err)}`,
    ];
    weeklyDiag.statusNote =
      "The refreshed weekly snapshot could not be saved; showing the last valid cached lines.";
    await registerFailure(startedAt);
    logger.error({ err }, "[weekly-odds] commit failed; dataset preserved");
    return { committed: false, rows: 0, status: "error" };
  }

  // Success.
  weeklyDiag.status = "success";
  weeklyDiag.statusNote = null;
  weeklyDiag.lastSuccessAt = new Date().toISOString();
  weeklyDiag.rowsAccepted = insertRows.length;
  weeklyDiag.consecutiveFailures = 0;
  weeklyDiag.nextEligibleAt = null;
  logger.info(
    {
      events: parsed.eventsParsed,
      rows: insertRows.length,
      books: weeklyDiag.booksAvailable,
      markets: weeklyDiag.marketsIngested,
      entityCost: weeklyDiag.entityCostEstimate,
      week: weeklyDiag.detectedWeek,
      staleRemoved: weeklyDiag.staleRowsRemoved,
    },
    "[weekly-odds] refresh committed",
  );
  return { committed: true, rows: insertRows.length, status: "success" };
}

async function registerFailure(now: Date): Promise<void> {
  weeklyDiag.consecutiveFailures += 1;
  const delay = backoffMs(weeklyDiag.consecutiveFailures);
  weeklyDiag.nextEligibleAt = new Date(now.getTime() + delay).toISOString();
  await persistRefreshState({
    status: weeklyDiag.status,
    attemptedAt: now,
    statusNote: weeklyDiag.statusNote,
    consecutiveFailures: weeklyDiag.consecutiveFailures,
    nextEligibleAt: new Date(weeklyDiag.nextEligibleAt),
  });
}

export { WEEKLY_PROVIDER_NAME };
export type { SgoUsageSnapshot };
