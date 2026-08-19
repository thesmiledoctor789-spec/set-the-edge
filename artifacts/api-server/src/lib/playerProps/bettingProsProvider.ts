// BettingPros provider — the AGGREGATOR source for NFL season-long player
// futures (2026). BettingPros is NOT a live sportsbook feed; it aggregates
// sportsbook lines and sits BELOW SportsGameOdds in source precedence.
//
// Endpoint, market IDs, book IDs, auth header and page limit were all verified
// during the one-time CSV import (scripts/import-bettingpros-props.ts) and are
// reused verbatim here. The API key is BettingPros' PUBLIC browser key (see
// config); it is NOT a user secret.
//
// This module is split into a network layer (fetchAllOffers) and a PURE parse
// layer (parseOffers) so parsing is unit-testable from fixtures without a DB or
// network. Season-scope validation for this source = the market_id allowlist
// (BETTINGPROS_MARKET_IDS) plus the season=2026 query param.

import { logger } from "../logger.js";
import {
  BETTINGPROS_API_KEY,
  BETTINGPROS_BASE_URL,
  BETTINGPROS_BOOK_IDS,
  BETTINGPROS_CONSENSUS_BOOK_ID,
  BETTINGPROS_MARKET_IDS,
  BETTINGPROS_ORIGIN,
  BETTINGPROS_PAGE_LIMIT,
  BETTINGPROS_REQUEST_SPACING_MS,
  SEASON,
  type MarketKey,
} from "./config.js";

export const BETTINGPROS_PROVIDER_NAME = "BettingPros";
export const BETTINGPROS_SOURCE = "bettingpros" as const;

// ── API response types (only the fields we consume). ────────────────────────
export interface BpLine {
  main?: boolean;
  is_off?: boolean;
  active?: boolean;
  line?: number | string | null;
  cost?: number | string | null; // American odds
  updated?: string | null; // e.g. "2026-08-18 02:02:34" (UTC, no tz suffix)
}
export interface BpBook {
  id: number;
  lines?: BpLine[];
}
export interface BpPlayer {
  first_name?: string;
  last_name?: string;
  team?: string | null;
  position?: string | null;
}
export interface BpParticipant {
  player?: BpPlayer;
}
export interface BpSelection {
  label?: string; // "Over" | "Under"
  books?: BpBook[];
}
export interface BpOffer {
  id?: number;
  market_id?: number;
  player_id?: number | string | null;
  participants?: BpParticipant[];
  selections?: BpSelection[];
}
export interface BpOffersResponse {
  _pagination?: { page?: number; total_pages?: number; total_items?: number };
  offers?: BpOffer[];
}

// ── Normalized row (one per player+market+book, over/under merged). ─────────
export interface BpPropRow {
  providerPlayerId: string | null; // BettingPros offer.player_id (as string)
  rawName: string;
  teamHint: string | null;
  positionHint: string | null;
  market: MarketKey;
  sportsbook: string; // display title (DraftKings/FanDuel/BetMGM/bet365)
  line: number;
  overOdds: number | null;
  underOdds: number | null;
  lastUpdated: Date;
}

/** A player/market observed in the complete provider response, line or no line. */
export interface BpPlayerMarketPresence {
  providerPlayerId: string | null;
  rawName: string;
  teamHint: string | null;
  positionHint: string | null;
  market: MarketKey;
}

export interface BpParseResult {
  rows: BpPropRow[];
  playerMarkets: BpPlayerMarketPresence[];
  rowsFetched: number; // total offers scanned
  rejectedByReason: Record<string, number>;
  perBook: Record<string, number>; // accepted rows per book title
  perMarket: Record<string, number>; // accepted rows per market key
  otherBooksSeen: Record<string, number>; // book_id -> count (never ingested)
  booksDetected: Set<string>;
  marketsDetected: Set<string>;
}

// ── Auth headers. The public key + Origin are required by BettingPros. ──────
export function buildBettingProsHeaders(): Record<string, string> {
  return {
    "x-api-key": BETTINGPROS_API_KEY,
    Origin: BETTINGPROS_ORIGIN,
    Accept: "application/json",
  };
}

/**
 * Parse the BettingPros "updated" timestamp. The API returns space-separated
 * UTC without a timezone suffix (e.g. "2026-08-18 02:02:34"); normalize to a
 * proper ISO-UTC string before parsing. Falls back to now() on bad input.
 */
export function parseBpUpdated(updated: string | null | undefined): Date {
  if (!updated) return new Date();
  const iso = updated.includes("T") ? updated : `${updated.replace(" ", "T")}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

/**
 * PURE: parse raw BettingPros offers into normalized rows with diagnostics.
 * Filtering (earliest possible):
 *   - market_id must be in the allowlist (season-scope validation) → market key
 *   - book id 0 (BettingPros Consensus) excluded; unknown book ids counted as
 *     otherBooksSeen and skipped (never ingested)
 *   - only main && !is_off lines are considered
 *   - Over/Under paired per book; if the paired lines diverge, the pair is
 *     rejected (side_pair_mismatch) rather than silently picking one.
 */
export function parseOffers(offers: BpOffer[]): BpParseResult {
  const rejectedByReason: Record<string, number> = {};
  const perBook: Record<string, number> = {};
  const perMarket: Record<string, number> = {};
  const otherBooksSeen: Record<string, number> = {};
  const booksDetected = new Set<string>();
  const marketsDetected = new Set<string>();
  const rows: BpPropRow[] = [];
  const playerMarkets: BpPlayerMarketPresence[] = [];
  const reject = (r: string) =>
    (rejectedByReason[r] = (rejectedByReason[r] ?? 0) + 1);
  let rowsFetched = 0;

  for (const offer of offers) {
    rowsFetched++;
    const market =
      offer.market_id != null ? BETTINGPROS_MARKET_IDS[offer.market_id] : undefined;
    if (!market) {
      reject("unmapped_market");
      continue;
    }
    const player = offer.participants?.[0]?.player;
    const name =
      player && (player.first_name || player.last_name)
        ? `${player.first_name ?? ""} ${player.last_name ?? ""}`.trim()
        : null;
    if (!name) {
      reject("no_player_metadata");
      continue;
    }
    const teamHint = player?.team ?? null;
    const positionHint = player?.position ?? null;
    const providerPlayerId =
      offer.player_id != null ? String(offer.player_id) : null;
    playerMarkets.push({
      providerPlayerId,
      rawName: name,
      teamHint,
      positionHint,
      market,
    });

    // Collect one candidate line per book per side (Over/Under).
    // bookId -> { over?: {line,cost,updated}, under?: {...} }
    type SideLine = { line: number; cost: number | null; updated: Date };
    const byBook = new Map<number, { over?: SideLine; under?: SideLine }>();

    for (const sel of offer.selections ?? []) {
      const label = (sel.label ?? "").toLowerCase();
      const side = label === "over" ? "over" : label === "under" ? "under" : null;
      if (!side) {
        reject("non_ou_side");
        continue;
      }
      for (const book of sel.books ?? []) {
        if (book.id === BETTINGPROS_CONSENSUS_BOOK_ID) {
          reject("consensus_book");
          continue;
        }
        const title = BETTINGPROS_BOOK_IDS[book.id];
        if (!title) {
          // Discovered but unsupported book — count, never ingest.
          const k = String(book.id);
          otherBooksSeen[k] = (otherBooksSeen[k] ?? 0) + 1;
          continue;
        }
        // Only main, on-board lines.
        const ln = (book.lines ?? []).find(
          (l) =>
            l.main === true &&
            l.is_off !== true &&
            l.active !== false,
        );
        if (!ln) {
          reject("off_board");
          continue;
        }
        const line = ln.line == null ? NaN : Number(ln.line);
        if (!Number.isFinite(line)) {
          reject("no_line");
          continue;
        }
        const costNum =
          ln.cost != null && ln.cost !== "" ? Number(ln.cost) : NaN;
        const cost = Number.isFinite(costNum) ? costNum : null;
        const entry = byBook.get(book.id) ?? {};
        entry[side] = { line, cost, updated: parseBpUpdated(ln.updated) };
        byBook.set(book.id, entry);
      }
    }

    for (const [bookId, sides] of byBook) {
      const title = BETTINGPROS_BOOK_IDS[bookId]!;
      const over = sides.over;
      const under = sides.under;
      // Need at least one side with a line.
      if (!over && !under) {
        reject("off_board");
        continue;
      }
      // If both sides present but their lines diverge, reject the pair.
      if (over && under && over.line !== under.line) {
        reject("side_pair_mismatch");
        continue;
      }
      const line = (over ?? under)!.line;
      const updated = [over?.updated, under?.updated]
        .filter((d): d is Date => d instanceof Date)
        .sort((a, b) => b.getTime() - a.getTime())[0]!;
      rows.push({
        providerPlayerId,
        rawName: name,
        teamHint,
        positionHint,
        market,
        sportsbook: title,
        line,
        overOdds: over?.cost ?? null,
        underOdds: under?.cost ?? null,
        lastUpdated: updated,
      });
      perBook[title] = (perBook[title] ?? 0) + 1;
      perMarket[market] = (perMarket[market] ?? 0) + 1;
      booksDetected.add(title);
      marketsDetected.add(market);
    }
  }

  return {
    rows,
    playerMarkets,
    rowsFetched,
    rejectedByReason,
    perBook,
    perMarket,
    otherBooksSeen,
    booksDetected,
    marketsDetected,
  };
}

// ── Network layer. ──────────────────────────────────────────────────────────
let lastRequestAt = 0;
async function space(): Promise<void> {
  const wait = lastRequestAt + BETTINGPROS_REQUEST_SPACING_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequestAt = Date.now();
}

/** Single page GET with one retry on transient failure. */
async function fetchPage(
  marketId: number,
  page: number,
): Promise<{ ok: true; data: BpOffersResponse } | { ok: false; error: string }> {
  const url = new URL(`${BETTINGPROS_BASE_URL}/offers`);
  url.searchParams.set("limit", String(BETTINGPROS_PAGE_LIMIT));
  url.searchParams.set("market_id", String(marketId));
  url.searchParams.set("season", String(SEASON));
  url.searchParams.set("sport", "NFL");
  url.searchParams.set("page", String(page));

  for (let attempt = 0; attempt < 2; attempt++) {
    await space();
    try {
      const res = await fetch(url.toString(), {
        headers: buildBettingProsHeaders(),
      });
      if (!res.ok) {
        const body = (await res.text().catch(() => "")).slice(0, 200);
        const error = `market ${marketId} page ${page} HTTP ${res.status}: ${body}`;
        logger.warn(
          { marketId, page, status: res.status },
          "[player-props][bp] request failed",
        );
        if (attempt === 0 && res.status >= 500) continue; // retry once on 5xx
        return { ok: false, error };
      }
      const data = (await res.json()) as BpOffersResponse;
      return { ok: true, data };
    } catch (err) {
      const error = `market ${marketId} page ${page} threw: ${String(
        (err as Error)?.message ?? err,
      )}`;
      if (attempt === 0) continue; // retry once on network error
      return { ok: false, error };
    }
  }
  return { ok: false, error: `market ${marketId} page ${page} exhausted retries` };
}

export interface BpFetchResult {
  offers: BpOffer[];
  apiErrors: string[];
}

/**
 * Fetch ALL offers across every allowlisted market, paginating each market via
 * _pagination.total_pages. Never throws; transport failures are collected in
 * apiErrors so the refresh layer can decide (validation) whether to commit.
 */
export async function fetchAllOffers(): Promise<BpFetchResult> {
  const offers: BpOffer[] = [];
  const apiErrors: string[] = [];

  for (const marketIdStr of Object.keys(BETTINGPROS_MARKET_IDS)) {
    const marketId = Number(marketIdStr);
    const first = await fetchPage(marketId, 1);
    if (!first.ok) {
      apiErrors.push(first.error);
      continue;
    }
    offers.push(...(first.data.offers ?? []));
    const totalPages = first.data._pagination?.total_pages ?? 1;
    for (let page = 2; page <= totalPages; page++) {
      const res = await fetchPage(marketId, page);
      if (!res.ok) {
        apiErrors.push(res.error);
        break; // stop this market; keep what we have
      }
      offers.push(...(res.data.offers ?? []));
    }
  }

  return { offers, apiErrors };
}
