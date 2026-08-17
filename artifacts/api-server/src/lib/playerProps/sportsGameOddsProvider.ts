// Production live provider: SportsGameOdds (SGO), https://sportsgameodds.com.
//
// Verified against the live API (see the milestone probe): base
// https://api.sportsgameodds.com/v2, auth header "X-Api-Key: <key>" from the
// SPORTSGAMEODDS_API_KEY Replit secret. The key is server-only and is NEVER
// logged, echoed, or sent to the frontend — only usage/quota numbers are.
//
// RATE / BUDGET (from GET /v2/account/usage, "amateur" free tier):
//   10 requests/minute, and CRITICALLY 2,500 max-entities PER MONTH — every
//   returned object counts as one entity. That monthly budget (not the request
//   rate) is the binding constraint, so refreshes run DAILY (see scheduler) and
//   every fetch filters as early as possible.
//
// SEASON-LONG DISCRIMINATION (verified): all NFL player props currently
// published are per-game (odd.periodID ∈ {game,1h,1q,2h,2q,3q,4q}) and ride on
// type="match" events. Season-long player props would arrive either as
// type="tournament"/type="prop" NFL events (currently ZERO for NFL) or as
// player odds carrying a non-game / futures periodID. As of the probe SGO
// offers NO 2026 NFL season-long player props on this tier, so discovery
// reports unavailable and ingestion is skipped WITHOUT error spam. The moment
// they appear (tournament/prop NFL events, or a season/futures periodID), the
// pipeline ingests them automatically — no code change needed.
//
// PLAYER-PROP ODD SHAPE (verified from a real event):
//   oddID   = "{statID}-{playerID}-{periodID}-{betTypeID}-{sideID}"
//             e.g. "receiving_yards-CLYDE_EDWARDSHELAIRE_1_NFL-game-ou-over"
//   statID  -> our market (via SGO_STATID_MARKET), statEntityID = playerID
//   betTypeID = "ou", sideID ∈ {over,under}
//   line    = odd.bookOverUnder (fallback fairOverUnder) or per-book overUnder
//   byBookmaker[<book>] = { odds:"-134", overUnder:"37.5",
//                           lastUpdatedAt:"ISO", available:true }
//   event.players[playerID] = { playerID, name, teamID, firstName, lastName }

import { logger } from "../logger.js";
import {
  SGO_BASE_URL,
  SGO_LEAGUE_ID,
  SGO_MIN_REQUEST_SPACING_MS,
  SGO_SEASON_PERIOD_IDS,
  SGO_SEASON_WINDOW_START,
  SGO_SEASON_WINDOW_END,
  SEASON,
  SPORTSBOOKS,
  type MarketKey,
} from "./config.js";

export const SGO_PROVIDER_NAME = "SportsGameOdds";

export const SGO_UNAVAILABLE_NOTE =
  "SportsGameOdds does not currently publish 2026 NFL season-long player props " +
  "on this tier (all NFL player props are per-game/weekly; NFL tournament/prop " +
  "events are empty). Serving the last live data plus seed/admin fallback; the " +
  "pipeline auto-ingests season-long props the moment SGO publishes them.";

// ── SGO stat → our normalized market map (spec: explicit table, no guessing).
// statIDs verified present in GET /v2/markets for NFL.
export const SGO_STATID_MARKET: Record<string, MarketKey> = {
  passing_yards: "passYds",
  passing_touchdowns: "passTds",
  passing_interceptions: "passInts",
  passing_attempts: "passAtt",
  passing_completions: "passComp",
  rushing_attempts: "rushAtt",
  rushing_yards: "rushYds",
  rushing_touchdowns: "rushTds",
  receiving_receptions: "receptions",
  receiving_yards: "recYds",
  receiving_touchdowns: "recTds",
};

/** Map an SGO statID to our normalized market key, or null if unmodeled. */
export function mapSgoMarket(statID: string): MarketKey | null {
  return SGO_STATID_MARKET[statID] ?? null;
}

// Our four ingested books (SGO bookmaker keys, verified in the market support
// map). Kept in a Set for O(1) filtering during parse.
const SGO_BOOK_KEYS = new Set(SPORTSBOOKS.map((b) => b.key));
const SGO_BOOK_TITLE = new Map(SPORTSBOOKS.map((b) => [b.key, b.title]));

// Known per-game / weekly period IDs — used ONLY to classify rejections in
// diagnostics (weekly_period_excluded vs unknown_period). The season decision
// itself is made by the SGO_SEASON_PERIOD_IDS allowlist, not this set.
const KNOWN_WEEKLY_PERIOD_IDS = new Set([
  "game",
  "1h",
  "2h",
  "1q",
  "2q",
  "3q",
  "4q",
  "ot",
]);

/**
 * Decide whether a player-prop odd is SEASON-LONG using an explicit ALLOWLIST
 * of season/futures period IDs (SGO_SEASON_PERIOD_IDS). Anything not on the
 * allowlist — per-game/quarter/half periods AND any new or unknown periodID —
 * is rejected, so an unrecognized provider period can never be silently
 * ingested as season-long.
 */
export function isSeasonLongPeriod(periodID: string): boolean {
  return SGO_SEASON_PERIOD_IDS.has(periodID);
}

/**
 * Validate that an event belongs to the target NFL 2026 season. Prefers an
 * explicit provider season field (event.season or info.season) and requires it
 * to equal SEASON; otherwise falls back to status.startsAt falling within the
 * conservative 2026-season window. Returns false for events with no usable
 * season signal so nothing gets stamped SEASON=2026 without evidence.
 */
export function isTargetSeasonEvent(ev: SgoEvent): boolean {
  const explicit = ev.season ?? ev.info?.season;
  if (explicit !== undefined && explicit !== null && explicit !== "") {
    const n = Number(explicit);
    return Number.isFinite(n) && n === SEASON;
  }
  const startsAt = ev.status?.startsAt;
  if (!startsAt) return false;
  const t = new Date(startsAt).getTime();
  if (!Number.isFinite(t)) return false;
  return (
    t >= SGO_SEASON_WINDOW_START.getTime() && t < SGO_SEASON_WINDOW_END.getTime()
  );
}

// ── API response types (only the fields we consume). ────────────────────────
export interface SgoByBookmaker {
  odds?: string; // American odds string, e.g. "-134"
  overUnder?: string; // the line for ou markets, e.g. "1250.5"
  spread?: string;
  lastUpdatedAt?: string; // ISO
  available?: boolean;
}

export interface SgoOdd {
  oddID: string;
  marketName?: string;
  statID: string;
  statEntityID: string; // playerID for player props
  periodID: string;
  betTypeID: string; // "ou" | "ml" | ...
  sideID: string; // "over" | "under" | ...
  bookOverUnder?: string;
  fairOverUnder?: string;
  byBookmaker?: Record<string, SgoByBookmaker>;
}

export interface SgoPlayer {
  playerID: string;
  name?: string;
  teamID?: string; // e.g. "KANSAS_CITY_CHIEFS_NFL"
  firstName?: string;
  lastName?: string;
}

export interface SgoEvent {
  eventID: string;
  sportID: string;
  leagueID: string;
  type: "match" | "prop" | "tournament";
  // Some responses may carry an explicit season (year or "2026" string); when
  // absent we validate via status.startsAt against the 2026 season window.
  season?: number | string;
  status?: { startsAt?: string };
  info?: { seasonWeek?: string; season?: number | string };
  players?: Record<string, SgoPlayer>;
  odds?: Record<string, SgoOdd>;
}

interface SgoListResponse<T> {
  success: boolean;
  error?: string;
  notice?: string;
  nextCursor?: string;
  data: T[];
}

interface SgoUsage {
  success: boolean;
  data?: {
    tier?: string;
    rateLimits?: {
      "per-month"?: { "max-entities"?: number; "current-entities"?: number };
    };
  };
}

/** A normalized season-long player-prop line ready for canonical matching. */
export interface SgoPropRow {
  providerPlayerId: string; // SGO playerID
  rawName: string; // player display name from SGO
  teamHint: string | null; // team abbrev derived from teamID
  market: MarketKey;
  sportsbook: string; // display title (DraftKings, ...)
  line: number;
  overOdds: number | null;
  underOdds: number | null;
  lastUpdated: Date;
  periodID: string;
  eventId: string;
}

/** Rate-limit / usage snapshot for diagnostics (numbers only, never the key). */
export interface SgoUsageSnapshot {
  tier: string | null;
  monthlyEntitiesUsed: number | null;
  monthlyEntitiesMax: number | null;
}

// ── Auth + rate-limited request layer. ───────────────────────────────────────
function apiKey(): string {
  const key = process.env.SPORTSGAMEODDS_API_KEY;
  if (!key)
    throw new Error("SPORTSGAMEODDS_API_KEY environment variable is not set");
  return key;
}

/** Build request headers. Exported (key-free shape) for auth unit tests. */
export function buildAuthHeaders(key: string): Record<string, string> {
  return { "X-Api-Key": key, Accept: "application/json" };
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
    logger.warn(
      { path, status: res.status },
      "[player-props][sgo] request failed",
    );
    return { ok: false, status: res.status, body: body.slice(0, 300) };
  }
  return { ok: true, data: (await res.json()) as T };
}

/** Fetch the account usage snapshot (numbers only). Best-effort; never throws. */
export async function fetchUsage(): Promise<SgoUsageSnapshot | null> {
  try {
    const res = await request<SgoUsage>("/account/usage");
    if (!res.ok) return null;
    const month = res.data.data?.rateLimits?.["per-month"];
    const snap: SgoUsageSnapshot = {
      tier: res.data.data?.tier ?? null,
      monthlyEntitiesUsed: month?.["current-entities"] ?? null,
      monthlyEntitiesMax: month?.["max-entities"] ?? null,
    };
    logger.info(
      {
        tier: snap.tier,
        monthlyEntitiesUsed: snap.monthlyEntitiesUsed,
        monthlyEntitiesMax: snap.monthlyEntitiesMax,
      },
      "[player-props][sgo] account usage",
    );
    return snap;
  } catch {
    return null;
  }
}

/**
 * Fetch NFL events of a given type, following cursor pagination up to a hard
 * page cap (budget guard). Returns all events plus any provider notice.
 */
async function fetchEvents(
  type: "match" | "prop" | "tournament",
  extra: Record<string, string>,
  maxPages: number,
): Promise<{ events: SgoEvent[]; notice: string | null; error: string | null }> {
  const events: SgoEvent[] = [];
  let cursor: string | undefined;
  let notice: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const params: Record<string, string> = {
      leagueID: SGO_LEAGUE_ID,
      type,
      ...extra,
    };
    if (cursor) params.cursor = cursor;
    const res = await request<SgoListResponse<SgoEvent>>("/events/", params);
    if (!res.ok) {
      return {
        events,
        notice,
        error: `events(${type}) HTTP ${res.status}: ${res.body}`,
      };
    }
    if (res.data.notice) notice = res.data.notice;
    if (!res.data.success) {
      return { events, notice, error: res.data.error ?? "unknown SGO error" };
    }
    events.push(...(res.data.data ?? []));
    cursor = res.data.nextCursor;
    if (!cursor) break;
  }
  return { events, notice, error: null };
}

export interface DiscoveryResult {
  providerAvailable: boolean;
  providerNote: string;
  seasonEvents: SgoEvent[]; // events likely carrying season-long player props
  usage: SgoUsageSnapshot | null;
  // Discovery-phase HTTP/provider errors, kept DISTINCT from "no markets" so
  // the refresh layer can tell a fetch failure apart from genuinely-empty.
  apiErrors: string[];
  wrongSeasonRejected: number; // events rejected as not-2026 during discovery
}

const SGO_FETCH_FAILED_NOTE =
  "SportsGameOdds discovery request failed; keeping the last live dataset. " +
  "This is a provider/network error, not an absence of markets — see admin " +
  "diagnostics apiErrors.";

/**
 * Budget-aware daily discovery: check whether SGO publishes 2026 NFL
 * season-long player props. Cheap by design — a small tournament-events probe
 * plus a tiny prop-events probe (both scoped to season=2026). Events are
 * validated against the target 2026 season BEFORE being considered. If neither
 * yields season-long player odds, report unavailable and skip ingestion.
 * HTTP/provider errors are surfaced distinctly (apiErrors) so callers can
 * distinguish a fetch failure from "no season-long markets yet".
 */
export async function discoverSeasonPlayerProps(): Promise<DiscoveryResult> {
  const usage = await fetchUsage();
  const apiErrors: string[] = [];
  try {
    // (a) tournament-type NFL events for the season (futures/season-long).
    const tourn = await fetchEvents(
      "tournament",
      { season: String(SEASON), limit: "5" },
      1,
    );
    if (tourn.error) apiErrors.push(`tournament: ${tourn.error}`);
    // (b) prop-type NFL events for the season.
    const prop = await fetchEvents(
      "prop",
      { season: String(SEASON), limit: "5" },
      1,
    );
    if (prop.error) apiErrors.push(`prop: ${prop.error}`);

    // If a discovery request actually FAILED (HTTP/provider error), report a
    // fetch-failure — do NOT claim "no markets". Keep the cache as-is.
    if (apiErrors.length > 0) {
      logger.warn(
        { apiErrors },
        "[player-props][sgo] discovery request(s) failed; keeping cache",
      );
      return {
        providerAvailable: false,
        providerNote: SGO_FETCH_FAILED_NOTE,
        seasonEvents: [],
        usage,
        apiErrors,
        wrongSeasonRejected: 0,
      };
    }

    // Strict filter chain: NFL league → target 2026 season → carries a
    // season-long player-prop ou odd in a modeled market.
    let wrongSeasonRejected = 0;
    const nflEvents = [...tourn.events, ...prop.events].filter(
      (ev) => ev.leagueID === SGO_LEAGUE_ID,
    );
    const targetSeason = nflEvents.filter((ev) => {
      if (isTargetSeasonEvent(ev)) return true;
      wrongSeasonRejected++;
      return false;
    });
    const seasonEvents = targetSeason.filter((ev) =>
      Object.values(ev.odds ?? {}).some(
        (o) =>
          o.betTypeID === "ou" &&
          mapSgoMarket(o.statID) !== null &&
          isSeasonLongPeriod(o.periodID),
      ),
    );

    if (seasonEvents.length === 0) {
      logger.info(
        {
          tournEvents: tourn.events.length,
          propEvents: prop.events.length,
          wrongSeasonRejected,
        },
        "[player-props][sgo] no 2026 NFL season-long player props published yet; skipping",
      );
      return {
        providerAvailable: false,
        providerNote: SGO_UNAVAILABLE_NOTE,
        seasonEvents: [],
        usage,
        apiErrors,
        wrongSeasonRejected,
      };
    }

    logger.info(
      { seasonEvents: seasonEvents.length, wrongSeasonRejected },
      "[player-props][sgo] season-long player props discovered",
    );
    return {
      providerAvailable: true,
      providerNote: `Live 2026 NFL season-long player props available from ${SGO_PROVIDER_NAME}.`,
      seasonEvents,
      usage,
      apiErrors,
      wrongSeasonRejected,
    };
  } catch (err) {
    const msg = String((err as Error)?.message ?? err);
    logger.error({ err }, "[player-props][sgo] discovery failed");
    return {
      providerAvailable: false,
      providerNote: SGO_FETCH_FAILED_NOTE,
      seasonEvents: [],
      usage,
      apiErrors: [`discovery threw: ${msg}`],
      wrongSeasonRejected: 0,
    };
  }
}

/**
 * Derive an NFL team abbreviation hint from an SGO teamID such as
 * "KANSAS_CITY_CHIEFS_NFL". We keep it loose (the matcher primarily uses the
 * name); returns null when we can't derive one. This is a hint only.
 */
export function teamHintFromTeamId(teamID: string | null | undefined): string | null {
  if (!teamID) return null;
  // Strip the trailing league token and normalize.
  const cleaned = teamID.replace(/_NFL$/i, "").replace(/_/g, " ").trim();
  return cleaned || null;
}

/**
 * Parse SGO events into normalized season-long player-prop rows. Pure function
 * (no network / no DB) so it is unit-testable from the saved fixtures.
 *
 * Filters applied here (earliest possible): NFL league, player-prop ou markets
 * in our normalization table, season-long period only (weekly excluded), and
 * only our four books. Over/under are merged into one row per (player, market,
 * book). Returns rows plus a per-reason rejection tally for diagnostics.
 */
export function parseSeasonPlayerProps(events: SgoEvent[]): {
  rows: SgoPropRow[];
  objectsReturned: number;
  rejectedByReason: Record<string, number>;
  booksDetected: Set<string>;
  marketsAccepted: Set<string>;
} {
  const rejectedByReason: Record<string, number> = {};
  const booksDetected = new Set<string>();
  const marketsAccepted = new Set<string>();
  const reject = (reason: string) => {
    rejectedByReason[reason] = (rejectedByReason[reason] ?? 0) + 1;
  };

  // Merge over/under per (player, market, book, event).
  const byKey = new Map<string, SgoPropRow>();
  let objectsReturned = 0;

  for (const ev of events) {
    if (ev.leagueID !== SGO_LEAGUE_ID) continue;
    // Strict season validation: never stamp SEASON on an event that is not the
    // target 2026 season. Count every odd on a wrong-season event as rejected.
    if (!isTargetSeasonEvent(ev)) {
      const oddCount = Object.keys(ev.odds ?? {}).length || 1;
      objectsReturned += oddCount;
      rejectedByReason["wrong_season"] =
        (rejectedByReason["wrong_season"] ?? 0) + oddCount;
      continue;
    }
    const players = ev.players ?? {};
    for (const odd of Object.values(ev.odds ?? {})) {
      objectsReturned++;
      if (odd.betTypeID !== "ou") {
        reject("not_ou_market");
        continue;
      }
      const market = mapSgoMarket(odd.statID);
      if (!market) {
        reject("unmodeled_market");
        continue;
      }
      if (!isSeasonLongPeriod(odd.periodID)) {
        // Distinguish a KNOWN per-game/weekly period from an unrecognized one
        // so a brand-new provider period surfaces in diagnostics rather than
        // hiding in the weekly tally.
        reject(
          KNOWN_WEEKLY_PERIOD_IDS.has(odd.periodID)
            ? "weekly_period_excluded"
            : "unknown_period",
        );
        continue;
      }
      const player = players[odd.statEntityID];
      if (!player || !player.name) {
        reject("no_player_metadata");
        continue;
      }
      const side = odd.sideID; // over | under
      if (side !== "over" && side !== "under") {
        reject("non_ou_side");
        continue;
      }

      const books = odd.byBookmaker ?? {};
      let anyBook = false;
      for (const [bookKey, entry] of Object.entries(books)) {
        if (!SGO_BOOK_KEYS.has(bookKey)) continue; // not one of our four books
        if (entry.available === false) continue;
        anyBook = true;
        const title = SGO_BOOK_TITLE.get(bookKey)!;
        booksDetected.add(title);

        // Line: prefer the per-book overUnder, else the odd-level book/fair line.
        const rawLine =
          entry.overUnder ?? odd.bookOverUnder ?? odd.fairOverUnder ?? null;
        const line = rawLine === null ? NaN : Number(rawLine);
        if (!Number.isFinite(line)) {
          reject("no_line");
          continue;
        }
        const oddsVal =
          entry.odds !== undefined && entry.odds !== "" ? Number(entry.odds) : null;
        const american = oddsVal !== null && Number.isFinite(oddsVal) ? oddsVal : null;
        const ts = entry.lastUpdatedAt ? new Date(entry.lastUpdatedAt) : new Date();

        const key = `${player.playerID}|${market}|${title}|${ev.eventID}`;
        let row = byKey.get(key);
        if (!row) {
          row = {
            providerPlayerId: player.playerID,
            rawName: player.name!,
            teamHint: teamHintFromTeamId(player.teamID),
            market,
            sportsbook: title,
            line,
            overOdds: null,
            underOdds: null,
            lastUpdated: ts,
            periodID: odd.periodID,
            eventId: ev.eventID,
          };
          byKey.set(key, row);
          marketsAccepted.add(market);
        }
        // Keep the line consistent; last one wins (same market/book).
        row.line = line;
        if (side === "over") row.overOdds = american;
        else row.underOdds = american;
        if (ts > row.lastUpdated) row.lastUpdated = ts;
      }
      if (!anyBook) reject("no_supported_book_odds");
    }
  }

  return {
    rows: [...byKey.values()],
    objectsReturned,
    rejectedByReason,
    booksDetected,
    marketsAccepted,
  };
}

export interface SgoRefreshOutcome {
  providerAvailable: boolean;
  providerNote: string;
  rows: SgoPropRow[];
  objectsReturned: number;
  rejectedByReason: Record<string, number>;
  booksDetected: string[];
  marketsAccepted: string[];
  usage: SgoUsageSnapshot | null;
  apiErrors: string[];
  // true when discovery FAILED at the transport/provider layer (HTTP/network),
  // as opposed to a clean "no season-long markets" result. Lets the refresh
  // layer set an error status/note instead of "market unavailable".
  fetchFailed: boolean;
}

/**
 * Full SGO acquisition: discover, and if season-long props are available parse
 * them into normalized rows with diagnostics. Never throws; returns an outcome
 * the refresh layer maps to DB rows + a diagnostics snapshot.
 */
export async function fetchSeasonPlayerProps(): Promise<SgoRefreshOutcome> {
  const discovery = await discoverSeasonPlayerProps();
  if (!discovery.providerAvailable) {
    const fetchFailed = discovery.apiErrors.length > 0;
    const rejectedByReason: Record<string, number> = {};
    if (discovery.wrongSeasonRejected > 0) {
      rejectedByReason["wrong_season"] = discovery.wrongSeasonRejected;
    }
    return {
      providerAvailable: false,
      providerNote: discovery.providerNote,
      rows: [],
      objectsReturned: 0,
      rejectedByReason,
      booksDetected: [],
      marketsAccepted: [],
      usage: discovery.usage,
      apiErrors: discovery.apiErrors,
      fetchFailed,
    };
  }

  const parsed = parseSeasonPlayerProps(discovery.seasonEvents);
  // Fold any discovery-phase wrong-season rejections into the parse tally.
  if (discovery.wrongSeasonRejected > 0) {
    parsed.rejectedByReason["wrong_season"] =
      (parsed.rejectedByReason["wrong_season"] ?? 0) +
      discovery.wrongSeasonRejected;
  }
  return {
    providerAvailable: true,
    providerNote: discovery.providerNote,
    rows: parsed.rows,
    objectsReturned: parsed.objectsReturned,
    rejectedByReason: parsed.rejectedByReason,
    booksDetected: [...parsed.booksDetected],
    marketsAccepted: [...parsed.marketsAccepted],
    usage: discovery.usage,
    apiErrors: discovery.apiErrors,
    fetchFailed: false,
  };
}
