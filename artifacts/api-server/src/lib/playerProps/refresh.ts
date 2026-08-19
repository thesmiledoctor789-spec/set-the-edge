// Discover → fetch → normalize → match → upsert for season-long player props.
// Unmatched rows are still stored (keyed by a raw-derived player_key) AND
// recorded in player_prop_unmatched so data is never silently discarded.

import { and, eq, inArray, lt, sql } from "drizzle-orm";
import {
  db,
  playerPropLinesTable,
  playerPropProviderCoverageTable,
  playerPropUnmatchedTable,
  type InsertPlayerPropLine,
  type InsertPlayerPropProviderCoverage,
  type InsertPlayerPropUnmatched,
} from "@workspace/db";
import { logger } from "../logger.js";

/**
 * Transaction handle type: the argument drizzle passes to the
 * `db.transaction(async (tx) => …)` callback. Derived from `db.transaction`
 * so it tracks the driver without importing driver-internal types.
 */
type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
import {
  SEASON,
  SPORTSBOOKS,
  SGO_BUDGET_WARN_RATIO,
  BETTINGPROS_MARKET_IDS,
  BETTINGPROS_MIN_ACCEPTED_ROWS,
  BETTINGPROS_MIN_MATCHED_PLAYERS,
} from "./config.js";
import { LIVE_SOURCES, SOURCE_PRECEDENCE } from "./consensus.js";
import {
  fetchSeasonPlayerProps as fetchSgoSeasonPlayerProps,
  SGO_PROVIDER_NAME,
  SGO_UNAVAILABLE_NOTE,
  type SgoPropRow,
} from "./sportsGameOddsProvider.js";
import {
  fetchAllOffers,
  parseOffers,
  BETTINGPROS_PROVIDER_NAME,
  BETTINGPROS_SOURCE,
  type BpPlayerMarketPresence,
  type BpPropRow,
} from "./bettingProsProvider.js";
import { type RawPropRow } from "./parse.js";
import {
  buildPlayerKey,
  matchPlayer,
  normalizeName,
  normalizePosition,
  normalizeTeam,
} from "./matching.js";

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

// ── BettingPros diagnostics: in-memory snapshot of the last BP refresh. ──────
export interface BettingProsDiagnostics {
  providerName: string;
  status:
    | "idle"
    | "success"
    | "validation_failed"
    | "fetch_failed"
    | "error";
  lastAttemptedAt: string | null;
  lastSuccessAt: string | null;
  rowsFetched: number; // offers scanned
  rowsAccepted: number; // rows committed
  playersMatched: number;
  playersUnmatched: number;
  sportsbooksFound: string[];
  marketsFound: string[];
  otherBooksSeen: Record<string, number>;
  rejectedByReason: Record<string, number>;
  validationFailures: string[];
  apiErrors: string[];
  datasetAgeHours: number | null; // age of newest bettingpros row
  staleRowsRemoved: number; // stale-line cleanup count on last commit
}

const bpDiagnostics: BettingProsDiagnostics = {
  providerName: BETTINGPROS_PROVIDER_NAME,
  status: "idle",
  lastAttemptedAt: null,
  lastSuccessAt: null,
  rowsFetched: 0,
  rowsAccepted: 0,
  playersMatched: 0,
  playersUnmatched: 0,
  sportsbooksFound: [],
  marketsFound: [],
  otherBooksSeen: {},
  rejectedByReason: {},
  validationFailures: [],
  apiErrors: [],
  datasetAgeHours: null,
  staleRowsRemoved: 0,
};

export function getBettingProsDiagnostics(): BettingProsDiagnostics {
  return {
    ...bpDiagnostics,
    sportsbooksFound: [...bpDiagnostics.sportsbooksFound],
    marketsFound: [...bpDiagnostics.marketsFound],
    otherBooksSeen: { ...bpDiagnostics.otherBooksSeen },
    rejectedByReason: { ...bpDiagnostics.rejectedByReason },
    validationFailures: [...bpDiagnostics.validationFailures],
    apiErrors: [...bpDiagnostics.apiErrors],
  };
}

/**
 * Pure sanity-threshold check for a BettingPros commit. Returns the list of
 * validation failures (empty = OK). A refresh below these thresholds is NOT
 * committed, preserving the previous valid dataset.
 */
export function checkBettingProsCounts(
  acceptedRows: number,
  matchedPlayers: number,
  minRows: number = BETTINGPROS_MIN_ACCEPTED_ROWS,
  minPlayers: number = BETTINGPROS_MIN_MATCHED_PLAYERS,
): string[] {
  const failures: string[] = [];
  if (acceptedRows < minRows) {
    failures.push(
      `accepted rows ${acceptedRows} below minimum ${minRows}`,
    );
  }
  if (matchedPlayers < minPlayers) {
    failures.push(
      `matched players ${matchedPlayers} below minimum ${minPlayers}`,
    );
  }
  return failures;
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

/** The season-long source actually serving a book's rows, mapped for the UI. */
export type SeasonSource =
  | "sportsgameodds"
  | "bettingpros"
  | "workbook"
  | null;

/** Map a raw row source (highest tier serving a book) to the UI SeasonSource. */
export function seasonSourceFromTier(tier: string | null): SeasonSource {
  if (tier === "sportsgameodds") return "sportsgameodds";
  if (tier === "bettingpros") return "bettingpros";
  if (tier === "admin_upload" || tier === "seed") return "workbook";
  return null; // odds_api (dormant) or unknown -> no UI label; treated below
}

/** Per-registered-book availability for the status endpoint. */
export interface BookAvailability {
  key: string; // The Odds API bookmaker key
  title: string; // display name
  available: boolean; // has at least one LIVE (SGO/odds_api) row this season
  liveRowCount: number; // count of live rows this season
  livePlayerCount: number; // distinct players with live season rows
  lastUpdated: string | null; // max last_updated across this book's rows
  note: string; // human-readable status
  seasonSource: SeasonSource; // tier-selected source serving this book's rows
  seasonSourceIsLive: boolean; // true only for sportsgameodds
}

/** One row of the per-book-per-source aggregate (from the DB or a test). */
export interface BookSourceAgg {
  sportsbook: string; // display title
  source: string; // row source
  rowCount: number;
  playerCount: number; // distinct player_key count
  lastUpdated: string | null; // ISO
}

/**
 * Pure mapping from the registered sportsbook list + a per-book-per-source
 * aggregate into per-book availability. For each book we pick the HIGHEST
 * source tier present (SOURCE_PRECEDENCE) — the source that actually serves
 * that book's season rows — and derive seasonSource/seasonSourceIsLive from it.
 *
 * `available` remains "has LIVE (SGO/odds_api) rows"; FanDuel (and any book
 * without qualifying markets) stays registered and is reported as unavailable —
 * we never fabricate data. A book served only by BettingPros/workbook is still
 * shown with its source label, but seasonSourceIsLive is false.
 */
export function computeBookAvailability(
  agg: BookSourceAgg[],
): BookAvailability[] {
  // Group aggregate rows by book title.
  const byTitle = new Map<string, BookSourceAgg[]>();
  for (const r of agg) {
    const list = byTitle.get(r.sportsbook) ?? [];
    list.push(r);
    byTitle.set(r.sportsbook, list);
  }

  return SPORTSBOOKS.map((book) => {
    const rows = byTitle.get(book.title) ?? [];
    // Winning tier = first source in precedence order that has rows here.
    let winning: BookSourceAgg | null = null;
    for (const tier of SOURCE_PRECEDENCE) {
      const hit = rows.find((r) => r.source === tier && Number(r.rowCount) > 0);
      if (hit) {
        winning = hit;
        break;
      }
    }
    const seasonSource = seasonSourceFromTier(winning?.source ?? null);
    const seasonSourceIsLive = winning?.source === "sportsgameodds";

    // "available" tracks LIVE season markets specifically.
    const liveRow = rows.find(
      (r) =>
        (r.source === "sportsgameodds" || r.source === "odds_api") &&
        Number(r.rowCount) > 0,
    );
    const available = !!liveRow;
    const shown = winning ?? liveRow ?? null;
    const rowCount = shown ? Number(shown.rowCount) : 0;
    const playerCount = shown ? Number(shown.playerCount) : 0;

    let note: string;
    if (seasonSourceIsLive) {
      note = `Live season markets available (${rowCount} rows).`;
    } else if (seasonSource === "bettingpros") {
      note = `Season lines via BettingPros (${rowCount} rows).`;
    } else if (seasonSource === "workbook") {
      note = `Season lines via workbook (${rowCount} rows).`;
    } else {
      note = `${book.title} — unavailable until markets appear.`;
    }

    return {
      key: book.key,
      title: book.title,
      available,
      liveRowCount: available ? Number(liveRow!.rowCount) : 0,
      livePlayerCount: available ? Number(liveRow!.playerCount) : 0,
      lastUpdated: shown ? shown.lastUpdated : null,
      note,
      seasonSource,
      seasonSourceIsLive,
    };
  });
}

/**
 * DB-backed per-book availability: aggregates season rows per book AND source,
 * then maps them via computeBookAvailability (which applies source precedence).
 */
export async function getBookAvailability(
  season: number = SEASON,
): Promise<BookAvailability[]> {
  const rows = await db
    .select({
      sportsbook: playerPropLinesTable.sportsbook,
      source: playerPropLinesTable.source,
      rowCount: sql<number>`count(*)::int`,
      playerCount: sql<number>`count(distinct ${playerPropLinesTable.playerKey})::int`,
      lastUpdated: sql<Date | null>`max(${playerPropLinesTable.lastUpdated})`,
    })
    .from(playerPropLinesTable)
    .where(
      and(
        eq(playerPropLinesTable.season, season),
        // Season-long markets only — weekly rows must not inflate per-book
        // counts once weekly markets exist.
        eq(playerPropLinesTable.scope, "season"),
      ),
    )
    .groupBy(playerPropLinesTable.sportsbook, playerPropLinesTable.source);

  return computeBookAvailability(
    rows.map((r) => ({
      sportsbook: r.sportsbook,
      source: r.source,
      rowCount: Number(r.rowCount),
      playerCount: Number(r.playerCount),
      lastUpdated: r.lastUpdated ? new Date(r.lastUpdated).toISOString() : null,
    })),
  );
}

/**
 * Pure: derive the top-level seasonSourceLabel from per-book availability.
 * The "dominant active tier" is the highest-precedence seasonSource present
 * across the registered books. Live (SGO) wins wording; BettingPros next;
 * workbook otherwise.
 */
export function deriveSeasonSourceLabel(books: BookAvailability[]): string {
  const sources = new Set(books.map((b) => b.seasonSource));
  if (sources.has("sportsgameodds")) {
    return "Season-long source: SportsGameOdds • Live";
  }
  if (sources.has("bettingpros")) {
    return "Season-long source: BettingPros";
  }
  if (sources.has("workbook")) {
    return "Season-long source: Reference workbook";
  }
  return "Season-long source: Unavailable";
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
 * Build canonical BettingPros lines plus complete-snapshot coverage.
 *
 * Every confidently matched player observed anywhere in the complete snapshot
 * receives coverage for every configured BettingPros market. `available`
 * reflects whether that player/market had at least one valid on-board line.
 * Unmatched or hint-mismatched identities are quarantined in the unmatched
 * table and never enter canonical line storage.
 */
export function buildBettingProsInsertRows(
  rows: BpPropRow[],
  playerMarkets: BpPlayerMarketPresence[] = rows.map((r) => ({
    providerPlayerId: r.providerPlayerId,
    rawName: r.rawName,
    teamHint: r.teamHint,
    positionHint: r.positionHint,
    market: r.market,
  })),
  snapshotAt: Date = new Date(),
): {
  lines: InsertPlayerPropLine[];
  coverage: InsertPlayerPropProviderCoverage[];
  unmatched: InsertPlayerPropUnmatched[];
  matchedPlayers: Set<string>;
  unmatchedPlayers: Set<string>;
} {
  const lines: InsertPlayerPropLine[] = [];
  const unmatched: InsertPlayerPropUnmatched[] = [];
  const matchedPlayers = new Set<string>();
  const unmatchedPlayers = new Set<string>();
  const unmatchedSeen = new Set<string>();
  const canonicalPlayerKeys = new Set<string>();
  const availablePlayerMarkets = new Set<string>();
  const matchesByIdentity = new Map<
    string,
    ReturnType<typeof matchPlayer>
  >();
  const configuredMarkets = [...new Set(Object.values(BETTINGPROS_MARKET_IDS))];

  type IdentityObservation = {
    providerPlayerId: string | null;
    rawName: string;
    teamHint: string | null;
    positionHint: string | null;
  };

  const identityKey = (r: IdentityObservation) =>
    `${normalizeName(r.rawName)}|${normalizeTeam(r.teamHint)}|${normalizePosition(r.positionHint)}`;

  const playerId = (r: IdentityObservation) =>
    r.providerPlayerId ?? identityKey(r);

  const getIdentityMatch = (r: IdentityObservation) => {
    const identity = identityKey(r);
    const existing = matchesByIdentity.get(identity);
    if (existing) return { identity, result: existing };
    const result = matchPlayer(r.rawName, r.teamHint, r.positionHint);
    matchesByIdentity.set(identity, result);
    return { identity, result };
  };

  // A provider player ID must describe one stable canonical identity throughout
  // the complete snapshot. If the same ID points at conflicting metadata (even
  // if one observation is otherwise matchable), quarantine every observation
  // for that ID rather than letting the first match become authoritative.
  const outcomesByProviderId = new Map<string, Set<string>>();
  for (const observation of [...playerMarkets, ...rows]) {
    if (!observation.providerPlayerId) continue;
    const { identity, result } = getIdentityMatch(observation);
    const outcome = result.matched
      ? `canonical:${buildPlayerKey(
          result.matched.name,
          result.matched.team,
          result.matched.position,
        )}`
      : `unmatched:${identity}`;
    const outcomes =
      outcomesByProviderId.get(observation.providerPlayerId) ??
      new Set<string>();
    outcomes.add(outcome);
    outcomesByProviderId.set(observation.providerPlayerId, outcomes);
  }
  const conflictedProviderIds = new Set(
    [...outcomesByProviderId.entries()]
      .filter(([, outcomes]) => outcomes.size > 1)
      .map(([id]) => id),
  );

  const matchIdentity = (r: IdentityObservation) => {
    const id = playerId(r);
    const { identity, result } = getIdentityMatch(r);
    return {
      id,
      identity,
      result,
      conflicted:
        r.providerPlayerId !== null &&
        conflictedProviderIds.has(r.providerPlayerId),
    };
  };

  const quarantine = (
    r: BpPlayerMarketPresence,
    id: string,
    identity: string,
    reason: string,
  ): void => {
    unmatchedPlayers.add(id);
    const key = `${id}|${identity}|${r.market}`;
    if (unmatchedSeen.has(key)) return;
    unmatchedSeen.add(key);
    unmatched.push({
      rawName: r.rawName,
      sportsbook: BETTINGPROS_PROVIDER_NAME,
      market: r.market,
      season: SEASON,
      reason,
    });
  };

  for (const presence of playerMarkets) {
    const { id, identity, result, conflicted } = matchIdentity(presence);
    if (conflicted || !result.matched) {
      quarantine(
        presence,
        id,
        identity,
        conflicted
          ? "bettingpros_provider_identity_conflict"
          : "bettingpros_no_canonical_match",
      );
      continue;
    }
    matchedPlayers.add(id);
    canonicalPlayerKeys.add(
      buildPlayerKey(
        result.matched.name,
        result.matched.team,
        result.matched.position,
      ),
    );
  }

  for (const r of rows) {
    const { id, identity, result, conflicted } = matchIdentity(r);
    if (conflicted || !result.matched) {
      quarantine(
        r,
        id,
        identity,
        conflicted
          ? "bettingpros_provider_identity_conflict"
          : "bettingpros_no_canonical_match",
      );
      continue;
    }

    const p = result.matched;
    const canonicalKey = buildPlayerKey(p.name, p.team, p.position);
    matchedPlayers.add(id);
    canonicalPlayerKeys.add(canonicalKey);
    availablePlayerMarkets.add(`${canonicalKey}|${r.market}`);
    lines.push({
      season: SEASON,
      scope: "season",
      week: null,
      eventId: null,
      playerRawName: r.rawName,
      providerPlayerId: r.providerPlayerId,
      playerKey: canonicalKey,
      displayName: p.name,
      position: p.position,
      nflTeam: p.team,
      market: r.market,
      sportsbook: r.sportsbook,
      line: r.line,
      overOdds: r.overOdds,
      underOdds: r.underOdds,
      source: BETTINGPROS_SOURCE,
      lastUpdated: r.lastUpdated,
    });
  }

  const coverage: InsertPlayerPropProviderCoverage[] = [];
  for (const playerKey of canonicalPlayerKeys) {
    for (const market of configuredMarkets) {
      coverage.push({
        season: SEASON,
        scope: "season",
        source: BETTINGPROS_SOURCE,
        playerKey,
        market,
        available: availablePlayerMarkets.has(`${playerKey}|${market}`),
        snapshotAt,
      });
    }
  }

  return {
    lines,
    coverage,
    unmatched,
    matchedPlayers,
    unmatchedPlayers,
  };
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
      // `source` is part of the uniqueness key, so a conflict is only ever
      // within the SAME source — different tiers coexist as separate rows.
      target: [
        playerPropLinesTable.season,
        playerPropLinesTable.scope,
        playerPropLinesTable.playerKey,
        playerPropLinesTable.market,
        playerPropLinesTable.sportsbook,
        playerPropLinesTable.source,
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
        lastUpdated: sql`excluded.last_updated`,
        fetchedAt: sql`now()`,
      },
    });
}

/**
 * Same upsert as `upsertLines` but bound to a caller-provided transaction
 * handle, so callers can atomically bundle upsert + unmatched insert + stale
 * delete inside a single db.transaction.
 */
async function upsertLinesTx(
  tx: DbTx,
  rows: InsertPlayerPropLine[],
): Promise<void> {
  if (rows.length === 0) return;
  await tx
    .insert(playerPropLinesTable)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        playerPropLinesTable.season,
        playerPropLinesTable.scope,
        playerPropLinesTable.playerKey,
        playerPropLinesTable.market,
        playerPropLinesTable.sportsbook,
        playerPropLinesTable.source,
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

  // ALL-OR-NOTHING (architect fix 2): if the provider reported ANY transport
  // error alongside "available", the dataset is incomplete — do NOT commit and
  // preserve the last good live dataset. (SGO's discovery already downgrades to
  // providerAvailable=false on errors; this is a defensive belt-and-braces so
  // a partial live fetch can never overwrite a full one.)
  if (outcome.apiErrors.length > 0) {
    diagnostics.status = "fetch_failed";
    diagnostics.objectsAccepted = 0;
    diagnostics.playersMatched = 0;
    diagnostics.playersUnmatched = 0;
    logger.warn(
      { apiErrors: outcome.apiErrors },
      "[player-props][sgo] partial fetch (errors present); NOT committing, keeping last live dataset",
    );
    return { rows: 0 };
  }

  const { lines, unmatched, matchedPlayers, unmatchedPlayers } =
    buildSgoInsertRows(outcome.rows);

  // Transactional commit (architect fix 3): upsert + unmatched insert atomically
  // so a mid-commit DB error rolls back both. SGO is upsert-only (no delete), so
  // a partial/empty fetch still preserves prior data.
  await db.transaction(async (tx) => {
    await upsertLinesTx(tx, lines);
    if (unmatched.length > 0) {
      await tx.insert(playerPropUnmatchedTable).values(unmatched);
    }
  });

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

// ── BettingPros safe refresh ─────────────────────────────────────────────────

/** Age of the newest complete BettingPros snapshot, or null if none exists. */
export async function bettingProsDatasetAgeHours(): Promise<number | null> {
  const [row] = await db
    .select({
      newest: sql<Date | null>`max(${playerPropProviderCoverageTable.snapshotAt})`,
    })
    .from(playerPropProviderCoverageTable)
    .where(
      and(
        eq(playerPropProviderCoverageTable.season, SEASON),
        eq(playerPropProviderCoverageTable.scope, "season"),
        eq(playerPropProviderCoverageTable.source, BETTINGPROS_SOURCE),
      ),
    );
  if (!row?.newest) return null;
  return (Date.now() - new Date(row.newest).getTime()) / 3_600_000;
}

/**
 * SAFE daily BettingPros refresh (spec):
 *   fetch → parse → match → validate (sanity thresholds) → COMMIT only on pass.
 * COMMIT = upsert the new rows (source='bettingpros', lastUpdated from the
 * BettingPros line timestamp), then delete ONLY season-scope source='bettingpros'
 * rows NOT touched by this run (stale-line cleanup / replace-on-change).
 * On ANY fetch or validation failure the previous valid dataset is left fully
 * intact (no upsert, no delete) and the failure is recorded in diagnostics.
 */
export async function refreshBettingPros(): Promise<{
  committed: boolean;
  rows: number;
}> {
  const startedAt = new Date();
  bpDiagnostics.lastAttemptedAt = startedAt.toISOString();
  bpDiagnostics.validationFailures = [];
  bpDiagnostics.apiErrors = [];

  // 1. Fetch (never throws).
  let fetched;
  try {
    fetched = await fetchAllOffers();
  } catch (err) {
    bpDiagnostics.status = "error";
    bpDiagnostics.apiErrors = [String((err as Error)?.message ?? err)];
    bpDiagnostics.datasetAgeHours = await bettingProsDatasetAgeHours();
    logger.error({ err }, "[player-props][bp] fetch threw; keeping dataset");
    return { committed: false, rows: 0 };
  }

  // 2. Parse.
  const parsed = parseOffers(fetched.offers);
  bpDiagnostics.rowsFetched = parsed.rowsFetched;
  bpDiagnostics.rejectedByReason = parsed.rejectedByReason;
  bpDiagnostics.otherBooksSeen = parsed.otherBooksSeen;
  bpDiagnostics.sportsbooksFound = [...parsed.booksDetected];
  bpDiagnostics.marketsFound = [...parsed.marketsDetected];
  bpDiagnostics.apiErrors = fetched.apiErrors;

  // ALL-OR-NOTHING (architect fix 2): ANY failed/malformed market or page means
  // this refresh is incomplete. We must NOT commit and must NOT run the stale
  // cleanup — otherwise a single failed market would wipe that market's
  // previously-valid BettingPros rows. The prior dataset is preserved fully and
  // the failure is recorded as fetch_failed with the per-market errors.
  if (fetched.apiErrors.length > 0) {
    bpDiagnostics.status = "fetch_failed";
    bpDiagnostics.rowsAccepted = 0;
    bpDiagnostics.playersMatched = 0;
    bpDiagnostics.playersUnmatched = 0;
    bpDiagnostics.datasetAgeHours = await bettingProsDatasetAgeHours();
    logger.warn(
      { apiErrors: fetched.apiErrors, rowsFetched: parsed.rowsFetched },
      "[player-props][bp] partial/failed fetch; NOT committing (dataset preserved)",
    );
    return { committed: false, rows: 0 };
  }

  // The authoritative observation point is when the complete paginated fetch
  // has finished successfully, not when it began. A live row updated while the
  // fetch was in flight is not genuinely newer than this completed snapshot.
  const snapshotCompletedAt = new Date();

  // 3. Match (build staged rows in memory — NOT yet committed).
  const built = buildBettingProsInsertRows(
    parsed.rows,
    parsed.playerMarkets,
    snapshotCompletedAt,
  );
  bpDiagnostics.playersMatched = built.matchedPlayers.size;
  bpDiagnostics.playersUnmatched = built.unmatchedPlayers.size;

  // 4. Validate sanity thresholds. Below threshold = NO commit.
  const failures = checkBettingProsCounts(
    built.lines.length,
    built.matchedPlayers.size,
  );
  if (failures.length > 0) {
    bpDiagnostics.status = "validation_failed";
    bpDiagnostics.rowsAccepted = 0;
    bpDiagnostics.validationFailures = failures;
    bpDiagnostics.datasetAgeHours = await bettingProsDatasetAgeHours();
    logger.warn(
      { failures, staged: built.lines.length },
      "[player-props][bp] validation failed; NOT committing (dataset preserved)",
    );
    return { committed: false, rows: 0 };
  }

  // 5. COMMIT (architect fix 3): upsert new rows, record unmatched, then remove
  // stale bettingpros rows this run did not touch — ALL inside a single
  // transaction so a mid-commit DB error rolls back everything and can never
  // leave a partial dataset. Stale = season-scope source='bettingpros' rows
  // whose fetchedAt predates this run's start (untouched this run).
  let staleRemoved = 0;
  try {
    await db.transaction(async (tx) => {
      await upsertLinesTx(tx, built.lines);
      if (built.unmatched.length > 0) {
        await tx.insert(playerPropUnmatchedTable).values(built.unmatched);
      }
      const del = await tx
        .delete(playerPropLinesTable)
        .where(
          and(
            eq(playerPropLinesTable.season, SEASON),
            eq(playerPropLinesTable.scope, "season"),
            eq(playerPropLinesTable.source, BETTINGPROS_SOURCE),
            lt(playerPropLinesTable.fetchedAt, startedAt),
          ),
        );
      staleRemoved = (del as { rowCount?: number })?.rowCount ?? 0;
      await tx
        .delete(playerPropProviderCoverageTable)
        .where(
          and(
            eq(playerPropProviderCoverageTable.season, SEASON),
            eq(playerPropProviderCoverageTable.scope, "season"),
            eq(playerPropProviderCoverageTable.source, BETTINGPROS_SOURCE),
          ),
        );
      if (built.coverage.length > 0) {
        await tx
          .insert(playerPropProviderCoverageTable)
          .values(built.coverage);
      }
    });
  } catch (err) {
    // Transaction rolled back — the previous dataset is fully intact.
    bpDiagnostics.status = "error";
    bpDiagnostics.rowsAccepted = 0;
    bpDiagnostics.staleRowsRemoved = 0;
    bpDiagnostics.apiErrors = [
      ...bpDiagnostics.apiErrors,
      `commit failed: ${String((err as Error)?.message ?? err)}`,
    ];
    bpDiagnostics.datasetAgeHours = await bettingProsDatasetAgeHours();
    logger.error(
      { err },
      "[player-props][bp] commit transaction failed; rolled back, dataset preserved",
    );
    return { committed: false, rows: 0 };
  }

  bpDiagnostics.status = "success";
  bpDiagnostics.lastSuccessAt = new Date().toISOString();
  bpDiagnostics.rowsAccepted = built.lines.length;
  bpDiagnostics.staleRowsRemoved = staleRemoved;
  bpDiagnostics.datasetAgeHours = await bettingProsDatasetAgeHours();

  logger.info(
    {
      rowsFetched: parsed.rowsFetched,
      rowsAccepted: built.lines.length,
      playersMatched: built.matchedPlayers.size,
      playersUnmatched: built.unmatchedPlayers.size,
      staleRemoved,
      sportsbooks: bpDiagnostics.sportsbooksFound,
      markets: bpDiagnostics.marketsFound,
      otherBooksSeen: parsed.otherBooksSeen,
    },
    "[player-props][bp] refresh committed",
  );
  return { committed: true, rows: built.lines.length };
}
