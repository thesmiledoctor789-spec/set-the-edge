// Discover → fetch → normalize → match → upsert for season-long player props.
// Unmatched rows are still stored (keyed by a raw-derived player_key) AND
// recorded in player_prop_unmatched so data is never silently discarded.

import { and, eq, sql } from "drizzle-orm";
import {
  db,
  playerPropLinesTable,
  playerPropUnmatchedTable,
  type InsertPlayerPropLine,
  type InsertPlayerPropUnmatched,
} from "@workspace/db";
import { logger } from "../logger.js";
import { SEASON, SPORTSBOOKS } from "./config.js";
import {
  discoverSeasonPropMarkets,
  fetchSeasonPlayerProps,
  PROVIDER_UNAVAILABLE_NOTE,
} from "./oddsApiProvider.js";
import { parsePropEvents, type RawPropRow } from "./parse.js";
import { buildPlayerKey, matchPlayer } from "./matching.js";

// In-process status surfaced by the /status route.
export interface RefreshStatus {
  lastRefreshAttempt: string | null;
  lastRefreshSuccess: string | null;
  providerAvailable: boolean;
  providerNote: string;
}

const status: RefreshStatus = {
  lastRefreshAttempt: null,
  lastRefreshSuccess: null,
  providerAvailable: false,
  providerNote: PROVIDER_UNAVAILABLE_NOTE,
};

export function getRefreshStatus(): RefreshStatus {
  return { ...status };
}

/** Per-registered-book availability for the status endpoint. */
export interface BookAvailability {
  key: string; // The Odds API bookmaker key
  title: string; // display name
  available: boolean; // has at least one LIVE (odds_api) row this season
  liveRowCount: number; // count of live rows this season
  livePlayerCount: number; // distinct players with live season odds_api rows
  lastUpdated: string | null; // max last_updated across this book's live rows
  note: string; // human-readable status, e.g. "unavailable until markets appear"
}

/** One row of the per-book live-count aggregate (from the DB or a test). */
export interface BookLiveAgg {
  sportsbook: string; // display title
  liveRowCount: number;
  livePlayerCount: number; // distinct player_key count
  lastUpdated: string | null; // ISO
}

/**
 * Pure mapping from the registered sportsbook list + a live-row aggregate into
 * per-book availability. A registered book is "available" only when it has
 * LIVE (source='odds_api') rows this season. FanDuel (and any book without
 * season markets yet) stays registered and is reported as unavailable — we
 * never fabricate data for it. Seed/admin rows do NOT make a book available.
 */
export function computeBookAvailability(
  liveAgg: BookLiveAgg[],
): BookAvailability[] {
  const byTitle = new Map(liveAgg.map((r) => [r.sportsbook, r]));
  return SPORTSBOOKS.map((book) => {
    const hit = byTitle.get(book.title);
    const liveRowCount = hit ? Number(hit.liveRowCount) : 0;
    const livePlayerCount = hit ? Number(hit.livePlayerCount) : 0;
    const available = liveRowCount > 0;
    return {
      key: book.key,
      title: book.title,
      available,
      liveRowCount,
      livePlayerCount,
      lastUpdated: hit ? hit.lastUpdated : null,
      note: available
        ? `Live season markets available (${liveRowCount} rows).`
        : `${book.title} — unavailable until markets appear.`,
    };
  });
}

/**
 * DB-backed per-book availability: aggregates live rows for the season and
 * maps them via computeBookAvailability.
 */
export async function getBookAvailability(
  season: number = SEASON,
): Promise<BookAvailability[]> {
  const rows = await db
    .select({
      sportsbook: playerPropLinesTable.sportsbook,
      liveRowCount: sql<number>`count(*)::int`,
      livePlayerCount: sql<number>`count(distinct ${playerPropLinesTable.playerKey})::int`,
      lastUpdated: sql<Date | null>`max(${playerPropLinesTable.lastUpdated})`,
    })
    .from(playerPropLinesTable)
    .where(
      and(
        eq(playerPropLinesTable.season, season),
        // Availability tracks LIVE, SEASON-LONG markets only ("Live season
        // markets" per the status contract) — weekly rows must not inflate
        // per-book counts once weekly markets exist.
        eq(playerPropLinesTable.scope, "season"),
        eq(playerPropLinesTable.source, "odds_api"),
      ),
    )
    .groupBy(playerPropLinesTable.sportsbook);

  return computeBookAvailability(
    rows.map((r) => ({
      sportsbook: r.sportsbook,
      liveRowCount: Number(r.liveRowCount),
      livePlayerCount: Number(r.livePlayerCount),
      lastUpdated: r.lastUpdated ? new Date(r.lastUpdated).toISOString() : null,
    })),
  );
}

/**
 * Convert parsed provider rows into DB insert rows, matching each raw name to
 * the canonical player list. Returns the line rows plus the unmatched records.
 */
export function buildInsertRows(
  raw: RawPropRow[],
  source: "odds_api" | "seed" | "admin_upload",
): { lines: InsertPlayerPropLine[]; unmatched: InsertPlayerPropUnmatched[] } {
  const lines: InsertPlayerPropLine[] = [];
  const unmatched: InsertPlayerPropUnmatched[] = [];

  for (const r of raw) {
    const result = matchPlayer(r.rawName);
    if (result.matched) {
      const p = result.matched;
      lines.push({
        season: SEASON,
        scope: "season",
        week: null,
        eventId: null,
        playerRawName: r.rawName,
        playerKey: buildPlayerKey(p.name, p.team, p.position),
        displayName: p.name,
        position: p.position,
        nflTeam: p.team,
        market: r.market,
        sportsbook: r.sportsbook,
        line: r.line,
        overOdds: r.overOdds,
        underOdds: r.underOdds,
        source,
        lastUpdated: r.lastUpdated,
      });
    } else {
      // Keep the raw row (keyed by raw name) so data isn't lost, AND record
      // the unmatched reason for admin visibility.
      lines.push({
        season: SEASON,
        scope: "season",
        week: null,
        eventId: null,
        playerRawName: r.rawName,
        playerKey: buildPlayerKey(r.rawName, null, null),
        displayName: r.rawName,
        position: null,
        nflTeam: null,
        market: r.market,
        sportsbook: r.sportsbook,
        line: r.line,
        overOdds: r.overOdds,
        underOdds: r.underOdds,
        source,
        lastUpdated: r.lastUpdated,
      });
      unmatched.push({
        rawName: r.rawName,
        sportsbook: r.sportsbook,
        market: r.market,
        season: SEASON,
        reason: result.reason ?? "unmatched",
      });
    }
  }

  return { lines, unmatched };
}

/**
 * A parsed admin-upload row: like RawPropRow but always carrying the operator-
 * supplied team + position (validated upstream). Kept structural so the CSV
 * parser's ParsedCsvRow satisfies it without a circular import.
 */
export interface AdminPropRow extends RawPropRow {
  team: string;
  position: string;
}

/**
 * Build insert rows for admin CSV uploads (source='admin_upload'). Admin rows
 * always carry an operator-supplied team + position, so:
 *   - matched rows use the canonical player (as usual);
 *   - UNMATCHED rows are still stored, keyed by the SUPPLIED team/position
 *     (not name-only), retain that team/position on the line, AND are recorded
 *     in player_prop_unmatched with reason 'admin_upload_no_canonical_match'.
 * Pure function (no DB / no network) so it is unit-testable.
 */
export function buildAdminInsertRows(rows: AdminPropRow[]): {
  lines: InsertPlayerPropLine[];
  unmatched: InsertPlayerPropUnmatched[];
} {
  const lines: InsertPlayerPropLine[] = [];
  const unmatched: InsertPlayerPropUnmatched[] = [];

  for (const r of rows) {
    const result = matchPlayer(r.rawName, r.team, r.position);
    if (result.matched) {
      const p = result.matched;
      lines.push({
        season: SEASON,
        scope: "season",
        week: null,
        eventId: null,
        playerRawName: r.rawName,
        playerKey: buildPlayerKey(p.name, p.team, p.position),
        displayName: p.name,
        position: p.position,
        nflTeam: p.team,
        market: r.market,
        sportsbook: r.sportsbook,
        line: r.line,
        overOdds: r.overOdds,
        underOdds: r.underOdds,
        source: "admin_upload",
        lastUpdated: r.lastUpdated,
      });
    } else {
      // Unmatched: keep the row, keyed by the operator-supplied team/position
      // so it stays distinct and sensible, and record it for admin visibility.
      lines.push({
        season: SEASON,
        scope: "season",
        week: null,
        eventId: null,
        playerRawName: r.rawName,
        playerKey: buildPlayerKey(r.rawName, r.team, r.position),
        displayName: r.rawName,
        position: r.position,
        nflTeam: r.team,
        market: r.market,
        sportsbook: r.sportsbook,
        line: r.line,
        overOdds: r.overOdds,
        underOdds: r.underOdds,
        source: "admin_upload",
        lastUpdated: r.lastUpdated,
      });
      unmatched.push({
        rawName: r.rawName,
        sportsbook: r.sportsbook,
        market: r.market,
        season: SEASON,
        reason: "admin_upload_no_canonical_match",
      });
    }
  }

  return { lines, unmatched };
}

export async function upsertLines(rows: InsertPlayerPropLine[]): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(playerPropLinesTable)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        playerPropLinesTable.season,
        playerPropLinesTable.scope,
        playerPropLinesTable.playerKey,
        playerPropLinesTable.market,
        playerPropLinesTable.sportsbook,
      ],
      set: {
        playerRawName: sql`excluded.player_raw_name`,
        displayName: sql`excluded.display_name`,
        position: sql`excluded.position`,
        nflTeam: sql`excluded.nfl_team`,
        line: sql`excluded.line`,
        overOdds: sql`excluded.over_odds`,
        underOdds: sql`excluded.under_odds`,
        source: sql`excluded.source`,
        lastUpdated: sql`excluded.last_updated`,
        fetchedAt: sql`now()`,
      },
    });
}

export async function recordUnmatched(
  rows: InsertPlayerPropUnmatched[],
): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(playerPropUnmatchedTable).values(rows);
}

/**
 * Seed the compiled 2026 lines if the table is empty. Live/admin refreshes
 * overwrite these rows. Returns the number of rows seeded.
 */
export async function seedIfEmpty(): Promise<number> {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(playerPropLinesTable);
  if (count > 0) return 0;

  const { SEED_PROPS, SEED_TAKEN_AT } = await import("./seedData.js");
  const raw: RawPropRow[] = SEED_PROPS.map((r) => ({
    rawName: r.name,
    market: r.market as RawPropRow["market"],
    sportsbook: r.sportsbook,
    line: r.line,
    overOdds: r.overOdds,
    underOdds: r.underOdds,
    lastUpdated: SEED_TAKEN_AT,
  }));
  const { lines } = buildInsertRows(raw, "seed");
  await upsertLines(lines);
  logger.info(
    { rows: lines.length },
    "[player-props] seeded empty table with compiled 2026 lines",
  );
  return lines.length;
}

/**
 * One full refresh cycle: discover the season market, and if available fetch,
 * parse, match, upsert. When the market is not offered, updates status and
 * returns without touching the cached rows (no error spam).
 */
export async function refreshPlayerProps(): Promise<{ rows: number }> {
  status.lastRefreshAttempt = new Date().toISOString();
  const discovery = await discoverSeasonPropMarkets();
  status.providerAvailable = discovery.providerAvailable;
  status.providerNote = discovery.providerNote;

  if (!discovery.providerAvailable || !discovery.sportKey) {
    return { rows: 0 }; // market not offered; keep cache as-is
  }

  const events = await fetchSeasonPlayerProps(
    discovery.sportKey,
    discovery.marketKeys,
  );
  const raw = parsePropEvents(events);
  if (raw.length === 0) {
    logger.warn(
      { sportKey: discovery.sportKey, events: events.length },
      "[player-props] refresh parsed 0 rows",
    );
    return { rows: 0 };
  }

  const { lines, unmatched } = buildInsertRows(raw, "odds_api");
  await upsertLines(lines);
  await recordUnmatched(unmatched);
  status.lastRefreshSuccess = new Date().toISOString();
  logger.info(
    { sportKey: discovery.sportKey, rows: lines.length, unmatched: unmatched.length },
    "[player-props] refresh complete",
  );
  return { rows: lines.length };
}
