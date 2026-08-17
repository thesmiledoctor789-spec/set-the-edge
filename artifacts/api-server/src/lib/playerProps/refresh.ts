// Discover → fetch → normalize → match → upsert for season-long player props.
// Unmatched rows are still stored (keyed by a raw-derived player_key) AND
// recorded in player_prop_unmatched so data is never silently discarded.

import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  playerPropLinesTable,
  playerPropUnmatchedTable,
  type InsertPlayerPropLine,
  type InsertPlayerPropUnmatched,
} from "@workspace/db";
import { logger } from "../logger.js";
import { SEASON, SPORTSBOOKS, SGO_BUDGET_WARN_RATIO } from "./config.js";
import { LIVE_SOURCES } from "./consensus.js";
import {
  fetchSeasonPlayerProps as fetchSgoSeasonPlayerProps,
  SGO_PROVIDER_NAME,
  SGO_UNAVAILABLE_NOTE,
  type SgoPropRow,
} from "./sportsGameOddsProvider.js";
import { type RawPropRow } from "./parse.js";
import { buildPlayerKey, matchPlayer } from "./matching.js";

// In-process status surfaced by the /status route.
export interface RefreshStatus {
  providerName: string;
  lastRefreshAttempt: string | null;
  lastRefreshSuccess: string | null;
  providerAvailable: boolean;
  providerNote: string;
}

const status: RefreshStatus = {
  providerName: SGO_PROVIDER_NAME,
  lastRefreshAttempt: null,
  lastRefreshSuccess: null,
  providerAvailable: false,
  providerNote: SGO_UNAVAILABLE_NOTE,
};

export function getRefreshStatus(): RefreshStatus {
  return { ...status };
}

// ── Admin diagnostics: in-memory snapshot of the last SGO refresh. ────────────
export interface RefreshDiagnostics {
  providerName: string;
  status: "idle" | "success" | "skipped_unavailable" | "fetch_failed" | "error";
  lastRefreshAttempt: string | null;
  lastSuccessfulFetch: string | null;
  objectsReturned: number;
  objectsFiltered: number; // returned - accepted (rejected/deduped)
  objectsAccepted: number; // rows accepted into the DB
  rejectedByReason: Record<string, number>;
  playersMatched: number;
  playersUnmatched: number;
  marketsAccepted: string[];
  booksDetected: string[];
  apiErrors: string[];
  rateLimit: {
    tier: string | null;
    monthlyEntitiesUsed: number | null;
    monthlyEntitiesMax: number | null;
  };
  liveDataAgeMs: number | null; // age of newest live row at refresh time
  budgetWarning: boolean; // monthly entity usage > SGO_BUDGET_WARN_RATIO
}

const diagnostics: RefreshDiagnostics = {
  providerName: SGO_PROVIDER_NAME,
  status: "idle",
  lastRefreshAttempt: null,
  lastSuccessfulFetch: null,
  objectsReturned: 0,
  objectsFiltered: 0,
  objectsAccepted: 0,
  rejectedByReason: {},
  playersMatched: 0,
  playersUnmatched: 0,
  marketsAccepted: [],
  booksDetected: [],
  apiErrors: [],
  rateLimit: { tier: null, monthlyEntitiesUsed: null, monthlyEntitiesMax: null },
  liveDataAgeMs: null,
  budgetWarning: false,
};

export function getRefreshDiagnostics(): RefreshDiagnostics {
  return { ...diagnostics, rejectedByReason: { ...diagnostics.rejectedByReason } };
}

/**
 * Pure helper: compute the budget-warning flag from a monthly entity usage
 * snapshot. Warns when usage exceeds SGO_BUDGET_WARN_RATIO of the max.
 */
export function isBudgetWarning(
  used: number | null,
  max: number | null,
): boolean {
  if (used === null || max === null || max <= 0) return false;
  return used / max > SGO_BUDGET_WARN_RATIO;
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
        // A book is "available" only when it has LIVE data (production SGO or
        // the dormant Odds API) — seed/admin rows never mark a book available.
        inArray(playerPropLinesTable.source, [...LIVE_SOURCES]),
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
        providerPlayerId: null,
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
        providerPlayerId: null,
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
 * Build DB insert rows from normalized SportsGameOdds rows (source =
 * 'sportsgameodds'). Matching uses the PROVIDER PLAYER ID context first —
 * matchPlayer receives the SGO name plus a team hint derived from the provider
 * teamID — and stores the provider playerID on every row. Unmatched rows are
 * still stored (raw-derived key) AND recorded, never silently dropped. Pure.
 */
export function buildSgoInsertRows(rows: SgoPropRow[]): {
  lines: InsertPlayerPropLine[];
  unmatched: InsertPlayerPropUnmatched[];
  matchedPlayers: Set<string>;
  unmatchedPlayers: Set<string>;
} {
  const lines: InsertPlayerPropLine[] = [];
  const unmatched: InsertPlayerPropUnmatched[] = [];
  const matchedPlayers = new Set<string>();
  const unmatchedPlayers = new Set<string>();

  for (const r of rows) {
    const result = matchPlayer(r.rawName, r.teamHint, null);
    if (result.matched) {
      const p = result.matched;
      matchedPlayers.add(r.providerPlayerId);
      lines.push({
        season: SEASON,
        scope: "season", // season-long only; weekly excluded upstream
        week: null,
        eventId: r.eventId,
        playerRawName: r.rawName,
        providerPlayerId: r.providerPlayerId,
        playerKey: buildPlayerKey(p.name, p.team, p.position),
        displayName: p.name,
        position: p.position,
        nflTeam: p.team,
        market: r.market,
        sportsbook: r.sportsbook,
        line: r.line,
        overOdds: r.overOdds,
        underOdds: r.underOdds,
        source: "sportsgameodds",
        lastUpdated: r.lastUpdated,
      });
    } else {
      unmatchedPlayers.add(r.providerPlayerId);
      lines.push({
        season: SEASON,
        scope: "season",
        week: null,
        eventId: r.eventId,
        playerRawName: r.rawName,
        providerPlayerId: r.providerPlayerId,
        playerKey: buildPlayerKey(r.rawName, r.teamHint, null),
        displayName: r.rawName,
        position: null,
        nflTeam: r.teamHint,
        market: r.market,
        sportsbook: r.sportsbook,
        line: r.line,
        overOdds: r.overOdds,
        underOdds: r.underOdds,
        source: "sportsgameodds",
        lastUpdated: r.lastUpdated,
      });
      unmatched.push({
        rawName: r.rawName,
        sportsbook: r.sportsbook,
        market: r.market,
        season: SEASON,
        reason: result.reason ?? "sgo_no_canonical_match",
      });
    }
  }

  return { lines, unmatched, matchedPlayers, unmatchedPlayers };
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
        providerPlayerId: sql`excluded.provider_player_id`,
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

/** Newest live-row lastUpdated for the season (for live-data-age diagnostics). */
async function liveDataAgeMs(): Promise<number | null> {
  const [row] = await db
    .select({
      newest: sql<Date | null>`max(${playerPropLinesTable.lastUpdated})`,
    })
    .from(playerPropLinesTable)
    .where(
      and(
        eq(playerPropLinesTable.season, SEASON),
        eq(playerPropLinesTable.scope, "season"),
        inArray(playerPropLinesTable.source, [...LIVE_SOURCES]),
      ),
    );
  if (!row?.newest) return null;
  return Date.now() - new Date(row.newest).getTime();
}

/**
 * One full refresh cycle against SportsGameOdds (the production live provider).
 *
 * Discover → (if season-long props available) fetch → normalize → match →
 * upsert, and always record a diagnostics snapshot + honest provider note.
 *
 * FAILURE/FALLBACK SEMANTICS (spec): on unavailability or fetch failure we do
 * NOT delete existing rows — upsert-only, so the last successful live dataset
 * survives with its timestamp. Errors are recorded, never thrown.
 */
export async function refreshPlayerProps(): Promise<{ rows: number }> {
  const nowIso = new Date().toISOString();
  status.lastRefreshAttempt = nowIso;
  diagnostics.lastRefreshAttempt = nowIso;

  let outcome;
  try {
    outcome = await fetchSgoSeasonPlayerProps();
  } catch (err) {
    logger.error({ err }, "[player-props][sgo] refresh threw; keeping cache");
    status.providerAvailable = false;
    status.providerNote = SGO_UNAVAILABLE_NOTE;
    diagnostics.status = "error";
    diagnostics.apiErrors = [String((err as Error)?.message ?? err)];
    return { rows: 0 };
  }

  status.providerAvailable = outcome.providerAvailable;
  status.providerNote = outcome.providerNote;

  // Rate-limit + budget diagnostics (numbers only).
  const used = outcome.usage?.monthlyEntitiesUsed ?? null;
  const max = outcome.usage?.monthlyEntitiesMax ?? null;
  diagnostics.rateLimit = {
    tier: outcome.usage?.tier ?? null,
    monthlyEntitiesUsed: used,
    monthlyEntitiesMax: max,
  };
  diagnostics.budgetWarning = isBudgetWarning(used, max);
  diagnostics.apiErrors = outcome.apiErrors;
  diagnostics.objectsReturned = outcome.objectsReturned;
  diagnostics.rejectedByReason = outcome.rejectedByReason;
  diagnostics.booksDetected = outcome.booksDetected;
  diagnostics.liveDataAgeMs = await liveDataAgeMs();

  if (!outcome.providerAvailable) {
    // Distinguish a genuine "no season-long markets yet" from a discovery
    // fetch failure (HTTP/network/provider error). Both keep the cache as-is,
    // but only the latter is an error condition with apiErrors populated.
    diagnostics.status = outcome.fetchFailed
      ? "fetch_failed"
      : "skipped_unavailable";
    diagnostics.objectsAccepted = 0;
    diagnostics.objectsFiltered = outcome.objectsReturned;
    diagnostics.playersMatched = 0;
    diagnostics.playersUnmatched = 0;
    diagnostics.marketsAccepted = [];
    if (outcome.fetchFailed) {
      logger.warn(
        { apiErrors: outcome.apiErrors },
        "[player-props][sgo] discovery fetch failed; keeping last live dataset",
      );
    }
    // Keep cache as-is; no error spam.
    return { rows: 0 };
  }

  const { lines, unmatched, matchedPlayers, unmatchedPlayers } =
    buildSgoInsertRows(outcome.rows);

  // Upsert-only: never delete, so a partial/empty fetch preserves prior data.
  await upsertLines(lines);
  await recordUnmatched(unmatched);

  status.lastRefreshSuccess = new Date().toISOString();
  diagnostics.status = "success";
  diagnostics.lastSuccessfulFetch = status.lastRefreshSuccess;
  diagnostics.objectsAccepted = lines.length;
  diagnostics.objectsFiltered = Math.max(0, outcome.objectsReturned - lines.length);
  diagnostics.playersMatched = matchedPlayers.size;
  diagnostics.playersUnmatched = unmatchedPlayers.size;
  diagnostics.marketsAccepted = outcome.marketsAccepted;
  diagnostics.liveDataAgeMs = await liveDataAgeMs();

  // Spec logging: objects returned / accepted / rejected-by-reason.
  logger.info(
    {
      objectsReturned: outcome.objectsReturned,
      objectsAccepted: lines.length,
      objectsFiltered: diagnostics.objectsFiltered,
      rejectedByReason: outcome.rejectedByReason,
      playersMatched: matchedPlayers.size,
      playersUnmatched: unmatchedPlayers.size,
      booksDetected: outcome.booksDetected,
      marketsAccepted: outcome.marketsAccepted,
    },
    "[player-props][sgo] refresh complete",
  );
  return { rows: lines.length };
}
