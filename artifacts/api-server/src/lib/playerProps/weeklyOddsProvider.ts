// WEEKLY board provider (Milestone 2): fetch + parse per-game NFL events and
// their game-level markets (moneyline / spread / total) PLUS player props from
// SportsGameOdds. Uses the EXISTING SGO integration (base v2, X-Api-Key from
// SPORTSGAMEODDS_API_KEY) — no new provider is created. The API key is
// server-only and never logged/echoed.
//
// BUDGET: the free "amateur" tier is 10 req/min AND ~2,500 entities/MONTH. The
// weekly refresh runs a small number of scheduled times per day (see config
// WEEKLY_ODDS_REFRESH_HOURS_UTC) and pages only upcoming NFL match events. Each
// returned object counts as one entity; we track an approximate entity cost per
// run in diagnostics.
//
// GAME-MARKET ODD SHAPE (verified against the live 2026 preseason board):
//   oddID = "{statID}-{statEntityID}-{periodID}-{betTypeID}-{sideID}"
//   moneyline: "points-home-game-ml-home" / "points-away-game-ml-away"
//              byBookmaker[b] = { odds:"+120", available, lastUpdatedAt }
//   spread:    "points-home-game-sp-home" / "points-away-game-sp-away"
//              byBookmaker[b] = { odds:"-110", spread:"+2", available, ... }
//   total:     "points-all-game-ou-over" / "points-all-game-ou-under"
//              byBookmaker[b] = { odds:"-110", overUnder:"38.5", available, ... }
//   player prop: "{statID}-{PLAYER_ID}-game-ou-{over|under}" with the player in
//              event.players[PLAYER_ID].
//
// event.teams.home/away.names.short = team abbreviation (e.g. "KC").
// event.info.seasonWeek = e.g. "Week 2" (SGO does NOT distinguish preseason —
// week type is derived from the event start date in weekly.ts).

import { logger } from "../logger.js";
import {
  SGO_BASE_URL,
  SGO_LEAGUE_ID,
  SGO_MIN_REQUEST_SPACING_MS,
  SPORTSBOOKS,
  WEEKLY_ODDS_MAX_PAGES,
  WEEKLY_ODDS_PAGE_LIMIT,
  WEEKLY_ODDS_PRECALL_ESTIMATE,
  type MarketKey,
} from "./config.js";
import {
  buildAuthHeaders,
  fetchUsage,
  mapSgoMarket,
  type SgoUsageSnapshot,
} from "./sportsGameOddsProvider.js";

export const WEEKLY_PROVIDER_NAME = "SportsGameOdds";

// Our four ingested books (SGO bookmaker key ↔ our normalized book key). SGO
// uses the same lowercase keys we register. Any other book returned by SGO is
// counted in diagnostics but never ingested.
const SGO_BOOK_KEYS = new Set(SPORTSBOOKS.map((b) => b.key));

// Player-prop category from a normalized MarketKey (for grouping in the UI).
export function categoryForMarket(market: MarketKey): "passing" | "rushing" | "receiving" | "other" {
  if (market.startsWith("pass")) return "passing";
  if (market.startsWith("rush")) return "rushing";
  if (market.startsWith("rec") || market === "receptions") return "receiving";
  return "other";
}

// ── SGO event/odd shapes we consume for the weekly board (superset of the
// season provider's shape — game markets carry teams + spread/overUnder).
export interface WeeklySgoTeam {
  statEntityID?: string;
  names?: { short?: string; medium?: string; long?: string };
  teamID?: string;
}
export interface WeeklySgoByBookmaker {
  odds?: string;
  overUnder?: string;
  spread?: string;
  lastUpdatedAt?: string;
  available?: boolean;
  /** SGO may mark the provider's primary offer at either level. */
  main?: boolean;
  isMain?: boolean;
  alternate?: boolean;
  isAlternate?: boolean;
  lineType?: string;
}
export interface WeeklySgoOdd {
  oddID: string;
  statID: string;
  statEntityID: string; // 'home'|'away'|'all' for game markets; playerID for props
  periodID: string;
  betTypeID: string; // 'ml'|'sp'|'ou'
  sideID: string; // 'home'|'away'|'over'|'under'
  bookOverUnder?: string;
  bookSpread?: string;
  fairOverUnder?: string;
  fairSpread?: string;
  /** Optional provider designation fields (not present on every endpoint). */
  main?: boolean;
  isMain?: boolean;
  alternate?: boolean;
  isAlternate?: boolean;
  lineType?: string;
  marketType?: string;
  byBookmaker?: Record<string, WeeklySgoByBookmaker>;
}
export interface WeeklySgoPlayer {
  playerID: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  teamID?: string;
}
export interface WeeklySgoEvent {
  eventID: string;
  leagueID: string;
  type: string;
  season?: number | string;
  info?: { seasonWeek?: string; season?: number | string };
  status?: { startsAt?: string; completed?: boolean; cancelled?: boolean };
  teams?: { home?: WeeklySgoTeam; away?: WeeklySgoTeam };
  players?: Record<string, WeeklySgoPlayer>;
  odds?: Record<string, WeeklySgoOdd>;
}

interface SgoListResponse<T> {
  success: boolean;
  error?: string;
  notice?: string;
  nextCursor?: string;
  data: T[];
}

function apiKey(): string {
  const key = process.env.SPORTSGAMEODDS_API_KEY;
  if (!key) throw new Error("SPORTSGAMEODDS_API_KEY environment variable is not set");
  return key;
}

let lastRequestAt = 0;
async function spaceOutRequests(): Promise<void> {
  const now = Date.now();
  const wait = lastRequestAt + SGO_MIN_REQUEST_SPACING_MS - now;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequestAt = Date.now();
}

async function request<T>(
  path: string,
  params: Record<string, string> = {},
): Promise<
  { ok: true; data: T } | { ok: false; status: number; body: string }
> {
  await spaceOutRequests();
  const url = new URL(`${SGO_BASE_URL}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url.toString(), { headers: buildAuthHeaders(apiKey()) });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    // Never include auth in logs; log path + status only.
    logger.warn({ path, status: res.status }, "[weekly-odds][sgo] request failed");
    return { ok: false, status: res.status, body: body.slice(0, 300) };
  }
  return { ok: true, data: (await res.json()) as T };
}

export interface WeeklyFetchResult {
  events: WeeklySgoEvent[];
  usage: SgoUsageSnapshot | null;
  apiErrors: string[];
  rateLimited: boolean; // any request returned HTTP 429
  objectsReturned: number; // billed entity cost: one object per returned event
  notice: string | null;
}

export interface WeeklyFetchWindow {
  /** Inclusive lower bound on event start (ISO). */
  startsAfter: string;
  /** Inclusive upper bound on event start (ISO). */
  startsBefore: string;
}

/**
 * Non-billable account-usage preflight. Call while holding the shared SGO lock
 * immediately before admitting a billable weekly events request.
 */
export async function fetchWeeklyUsage(): Promise<SgoUsageSnapshot | null> {
  return fetchUsage();
}

/**
 * SportsGameOdds bills /events by event object, regardless of nested odds.
 * Clamp pagination so env overrides cannot return more event entities than the
 * amount reserved by the admission gate.
 */
export function weeklyRequestLimits(): {
  pageLimit: number;
  maxPages: number;
  maxEventEntities: number;
} {
  const reservation = Math.max(1, Math.floor(WEEKLY_ODDS_PRECALL_ESTIMATE));
  const pageLimit = Math.max(
    1,
    Math.min(100, Math.floor(WEEKLY_ODDS_PAGE_LIMIT), reservation),
  );
  const maxPages = Math.max(
    1,
    Math.min(
      Math.floor(WEEKLY_ODDS_MAX_PAGES),
      Math.floor(reservation / pageLimit),
    ),
  );
  return { pageLimit, maxPages, maxEventEntities: pageLimit * maxPages };
}

/**
 * Fetch NFL match events (finalized=false) STARTING WITHIN the given window
 * (active + next week only), with cursor pagination up to the budget page cap.
 * Constraining to the window is the single biggest entity-cost reduction — we
 * never pull the whole finalized=false NFL slate.
 *
 * Returns raw events + usage + a distinct rate-limit flag so the refresh layer
 * can back off honestly instead of retrying. Never throws.
 */
export async function fetchWeeklyEvents(
  window?: WeeklyFetchWindow,
): Promise<WeeklyFetchResult> {
  const events: WeeklySgoEvent[] = [];
  const apiErrors: string[] = [];
  let rateLimited = false;
  let notice: string | null = null;
  let cursor: string | undefined;
  let objectsReturned = 0;
  const limits = weeklyRequestLimits();

  try {
    for (let page = 0; page < limits.maxPages; page++) {
      const params: Record<string, string> = {
        leagueID: SGO_LEAGUE_ID,
        type: "match",
        finalized: "false",
        limit: String(limits.pageLimit),
      };
      if (window) {
        params.startsAfter = window.startsAfter;
        params.startsBefore = window.startsBefore;
      }
      if (cursor) params.cursor = cursor;
      const res = await request<SgoListResponse<WeeklySgoEvent>>("/events/", params);
      if (!res.ok) {
        if (res.status === 429) rateLimited = true;
        apiErrors.push(`events(match) HTTP ${res.status}: ${res.body}`);
        break;
      }
      if (res.data.notice) notice = res.data.notice;
      if (!res.data.success) {
        apiErrors.push(res.data.error ?? "unknown SGO error");
        break;
      }
      const page_events = res.data.data ?? [];
      objectsReturned += page_events.length;
      events.push(...page_events);
      cursor = res.data.nextCursor;
      if (!cursor) break;
    }
  } catch (err) {
    apiErrors.push(`fetch threw: ${String((err as Error)?.message ?? err)}`);
  }

  // Read usage AFTER the events request so the persisted admission ledger can
  // reconcile to the provider's authoritative post-call monthly total. The
  // previous pre-call snapshot left every run charged at the conservative
  // reservation and exhausted the month after only four runs.
  const usage = await fetchUsage();
  return { events, usage, apiErrors, rateLimited, objectsReturned, notice };
}

// ── Normalized weekly line (one selection at one book). ──────────────────────
export interface WeeklyLineRow {
  providerEventId: string;
  homeTeam: string;
  awayTeam: string;
  eventStart: Date | null;
  seasonWeekLabel: string | null; // raw SGO seasonWeek, e.g. "Week 2"
  marketKey: string; // 'moneyline'|'spread'|'total'|<MarketKey>
  marketClass: "game" | "player_prop";
  side: string; // home|away|over|under
  category: "passing" | "rushing" | "receiving" | "other" | "game";
  playerName: string | null;
  providerPlayerId: string; // '' for game markets
  sportsbook: string; // our normalized book key
  line: number | null;
  odds: number;
  available: boolean;
  lastUpdated: Date;
}

export interface WeeklyParseResult {
  rows: WeeklyLineRow[];
  eventsParsed: number;
  booksDetected: Set<string>;
  otherBooksSeen: Record<string, number>;
  marketsDetected: Set<string>;
  rejectedByReason: Record<string, number>;
}

/**
 * SportsGameOdds returns alternate lines as additional odds objects.  They
 * cannot share the board identity with the main offer: doing so makes the
 * result depend on Object.values() order and can overwrite the main line at
 * the database upsert.  Prefer explicit provider metadata, then the canonical
 * SGO odd-id shape.  Unknown/alternate designations are never admitted.
 */
function oddDesignation(
  odd: WeeklySgoOdd,
): { alternate: boolean; main: boolean; canonical: boolean } {
  const raw = odd as WeeklySgoOdd & Record<string, unknown>;
  const text = [raw.oddID, raw.betTypeID, raw.periodID, raw.marketType, raw.lineType]
    .filter((v): v is string => typeof v === "string")
    .join(" ")
    .toLowerCase();
  const explicitAlternate =
    raw.alternate === true ||
    raw.isAlternate === true ||
    text.includes("alternate") ||
    /\balt(?:ernate)?(?:line)?\b/.test(text);
  if (explicitAlternate)
    return { alternate: true, main: false, canonical: false };
  const main = raw.main === true || raw.isMain === true;
  // The documented primary shape is stat-entity-game-{ml|sp|ou}-side.
  // Prefixes (stat IDs and player IDs) may themselves contain dashes, so use
  // the stable canonical suffix rather than splitting on "-".
  const canonical =
    odd.oddID ===
    [odd.statID, odd.statEntityID, odd.periodID, odd.betTypeID, odd.sideID].join(
      "-",
    ) &&
    odd.periodID === "game" &&
    ["ml", "sp", "ou"].includes(odd.betTypeID) &&
    ["home", "away", "over", "under"].includes(odd.sideID);
  return { alternate: false, main, canonical };
}

function bookmakerDesignation(
  entry: WeeklySgoByBookmaker,
): { rejected: boolean; main: boolean } {
  const raw = entry as WeeklySgoByBookmaker & Record<string, unknown>;
  const alternate =
    raw.alternate === true ||
    raw.isAlternate === true ||
    (typeof raw.lineType === "string" &&
      /\balt(?:ernate)?(?:line)?\b/i.test(raw.lineType))
  if (alternate) return { rejected: true, main: false };
  return {
    rejected: false,
    main: raw.main === true || raw.isMain === true,
  };
}

function rowIdentity(r: WeeklyLineRow): string {
  return [
    r.providerEventId,
    r.marketKey,
    r.marketClass,
    r.side,
    r.providerPlayerId,
    r.sportsbook,
  ].join("\u0001");
}

/** Team abbreviation from an SGO team object. */
function teamAbbrev(t: WeeklySgoTeam | undefined): string | null {
  return t?.names?.short ?? null;
}

function parseAmerican(v: string | undefined): number | null {
  if (v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parse SGO match events into normalized weekly line rows. Pure (no network /
 * no DB) so it is unit-testable from fixtures. Handles moneyline / spread /
 * total game markets and player-prop ou markets, filtered to our four books.
 */
export function parseWeeklyEvents(events: WeeklySgoEvent[]): WeeklyParseResult {
  const candidates: { row: WeeklyLineRow; rank: number; oddID: string }[] = [];
  const booksDetected = new Set<string>();
  const otherBooksSeen: Record<string, number> = {};
  const marketsDetected = new Set<string>();
  const rejectedByReason: Record<string, number> = {};
  const reject = (r: string) => {
    rejectedByReason[r] = (rejectedByReason[r] ?? 0) + 1;
  };
  let eventsParsed = 0;

  for (const ev of events) {
    if (ev.leagueID !== SGO_LEAGUE_ID) {
      reject("wrong_league");
      continue;
    }
    if (ev.status?.completed || ev.status?.cancelled) {
      reject("event_finished");
      continue;
    }
    const home = teamAbbrev(ev.teams?.home);
    const away = teamAbbrev(ev.teams?.away);
    if (!home || !away) {
      reject("no_team_abbrev");
      continue;
    }
    const eventStart = ev.status?.startsAt ? new Date(ev.status.startsAt) : null;
    const seasonWeekLabel = ev.info?.seasonWeek ?? null;
    const players = ev.players ?? {};
    eventsParsed++;

    for (const odd of Object.values(ev.odds ?? {})) {
      const designation = oddDesignation(odd);
      if (designation.alternate) {
        for (const bookKey of Object.keys(odd.byBookmaker ?? {})) {
          if (!SGO_BOOK_KEYS.has(bookKey))
            otherBooksSeen[bookKey] = (otherBooksSeen[bookKey] ?? 0) + 1;
        }
        reject("alternate_line");
        continue;
      }
      // Only game-period markets on the weekly board.
      if (odd.periodID !== "game") {
        reject("non_game_period");
        continue;
      }

      const isPlayerProp =
        odd.statEntityID !== "home" &&
        odd.statEntityID !== "away" &&
        odd.statEntityID !== "all";

      let marketKey: string;
      let marketClass: "game" | "player_prop";
      let category: WeeklyLineRow["category"];
      let side: string;
      let playerName: string | null = null;
      let providerPlayerId = "";

      if (isPlayerProp) {
        // Player prop: normalize the statID to our market key.
        if (odd.betTypeID !== "ou") {
          reject("player_non_ou");
          continue;
        }
        const mk = mapSgoMarket(odd.statID);
        if (!mk) {
          reject("unmodeled_player_market");
          continue;
        }
        const player = players[odd.statEntityID];
        if (!player?.name) {
          reject("no_player_metadata");
          continue;
        }
        if (odd.sideID !== "over" && odd.sideID !== "under") {
          reject("player_non_ou_side");
          continue;
        }
        marketKey = mk;
        marketClass = "player_prop";
        category = categoryForMarket(mk);
        side = odd.sideID;
        playerName = player.name;
        providerPlayerId = player.playerID;
      } else {
        // Game market: moneyline / spread / total.
        if (odd.betTypeID === "ml") {
          marketKey = "moneyline";
          if (odd.sideID !== "home" && odd.sideID !== "away") {
            reject("ml_bad_side");
            continue;
          }
          side = odd.sideID;
        } else if (odd.betTypeID === "sp") {
          marketKey = "spread";
          if (odd.sideID !== "home" && odd.sideID !== "away") {
            reject("sp_bad_side");
            continue;
          }
          side = odd.sideID;
        } else if (odd.betTypeID === "ou") {
          marketKey = "total";
          if (odd.sideID !== "over" && odd.sideID !== "under") {
            reject("ou_bad_side");
            continue;
          }
          side = odd.sideID;
        } else {
          reject("unmodeled_game_market");
          continue;
        }
        marketClass = "game";
        category = "game";
      }

      const books = odd.byBookmaker ?? {};
      let anyBook = false;
      for (const [bookKey, entry] of Object.entries(books)) {
        const bookDesignation = bookmakerDesignation(entry);
        if (bookDesignation.rejected) {
          reject("alternate_line");
          continue;
        }
        if (!designation.main && !bookDesignation.main && !designation.canonical) {
          if (!SGO_BOOK_KEYS.has(bookKey))
            otherBooksSeen[bookKey] = (otherBooksSeen[bookKey] ?? 0) + 1;
          reject("noncanonical_offer");
          continue;
        }
        if (!SGO_BOOK_KEYS.has(bookKey)) {
          otherBooksSeen[bookKey] = (otherBooksSeen[bookKey] ?? 0) + 1;
          continue;
        }
        const odds = parseAmerican(entry.odds);
        if (odds === null) {
          reject("no_odds");
          continue;
        }
        // Line: total → overUnder; spread → spread; moneyline → none.
        let line: number | null = null;
        if (marketKey === "total") {
          line = parseAmerican(entry.overUnder ?? odd.bookOverUnder ?? odd.fairOverUnder);
          if (line === null) {
            reject("no_total_line");
            continue;
          }
        } else if (marketKey === "spread") {
          line = parseAmerican(entry.spread ?? odd.bookSpread ?? odd.fairSpread);
          if (line === null) {
            reject("no_spread_line");
            continue;
          }
        } else if (marketClass === "player_prop") {
          line = parseAmerican(entry.overUnder ?? odd.bookOverUnder ?? odd.fairOverUnder);
          if (line === null) {
            reject("no_prop_line");
            continue;
          }
        }

        anyBook = true;
        booksDetected.add(bookKey);
        marketsDetected.add(marketKey);
        const ts = entry.lastUpdatedAt ? new Date(entry.lastUpdatedAt) : new Date();
        candidates.push({ row: {
          providerEventId: ev.eventID,
          homeTeam: home,
          awayTeam: away,
          eventStart,
          seasonWeekLabel,
          marketKey,
          marketClass,
          side,
          category,
          playerName,
          providerPlayerId,
          sportsbook: bookKey,
          line,
          odds,
          available: entry.available !== false,
          lastUpdated: ts,
        }, rank: designation.main || bookDesignation.main ? 3 : 2, oddID: odd.oddID });
      }
      if (!anyBook) reject("no_supported_book_odds");
    }
  }

  // Select once per persisted identity.  This is deliberately independent of
  // provider object order and therefore safe before DB dedupe/upsert.
  const grouped = new Map<
    string,
    { row: WeeklyLineRow; rank: number; oddID: string }[]
  >();
  for (const candidate of candidates) {
    const key = rowIdentity(candidate.row);
    const group = grouped.get(key) ?? [];
    group.push(candidate);
    grouped.set(key, group);
  }

  const rows: WeeklyLineRow[] = [];
  for (const key of [...grouped.keys()].sort()) {
    const group = grouped.get(key)!;
    const maxRank = Math.max(...group.map((candidate) => candidate.rank));
    const top = group.filter((candidate) => candidate.rank === maxRank);
    const baseline = top[0].row;
    const equivalent = top.every(
      ({ row }) =>
        row.line === baseline.line &&
        row.odds === baseline.odds &&
        row.playerName === baseline.playerName &&
        row.providerPlayerId === baseline.providerPlayerId &&
        row.marketClass === baseline.marketClass &&
        row.available === baseline.available,
    );
    if (!equivalent) {
      reject("ambiguous_main_offer");
      continue;
    }
    let selected = top[0].row;
    for (const candidate of top.slice(1)) {
      if (candidate.row.lastUpdated.getTime() > selected.lastUpdated.getTime())
        selected = candidate.row;
    }
    rows.push(selected);
  }

  return {
    rows,
    eventsParsed,
    booksDetected,
    otherBooksSeen,
    marketsDetected,
    rejectedByReason,
  };
}
