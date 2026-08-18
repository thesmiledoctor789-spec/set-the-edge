// PURE Parlay pricing engine (no React, no side effects). Consumes selected
// legs (+ optional direct quotes + optional current board + optional per-event
// prop snapshots) and returns a fully-structured priced parlay the UI renders
// verbatim.
//
// Per-book pricing rule (spec §SPORTSBOOK COMPARISON / §MISSING LEGS):
//   A book prices the parlay ONLY if it CURRENTLY offers EVERY leg's EXACT
//   selection (same event, market, side, player, LINE). We discover this by
//   building an exact-selection quote index from the already-fetched board +
//   prop snapshots, keyed by eventId|marketKey|selection|providerPlayerId|line|
//   book. This is CROSS-BOOK: a leg the user picked at DraftKings is still
//   priced at FanDuel when FanDuel offers that same exact selection — using
//   FanDuel's OWN current odds from the index, not the leg's DK snapshot.
//   The combined price = product of THAT book's decimal odds for each leg. We
//   NEVER substitute another book's price for a missing leg, and a book that
//   only offers a DIFFERENT line is "missing" (surfaced as a different-line
//   note). Best book = highest combined DECIMAL price (converted to American
//   only for display). Direct sportsbook quotes, when injected AND validated,
//   OVERRIDE the calculated price and are labeled "sportsbook".

import type { BoardEvent, EventMarkets, WeeklyBoard } from "../weeklyModels";
import {
  americanToDecimal,
  decimalToAmerican,
} from "./odds";
import {
  identityOf,
  isSameGame,
  legsKeyOf,
  PARLAY_BOOKS,
  type DirectQuote,
  type DirectQuoteMap,
  type ParlayLeg,
  type PropSnapshotMap,
} from "./parlayModels";

const HOUR_MS = 60 * 60 * 1000;

// A single-leg slip is NOT a parlay — it's one selection compared across books.
export type PricingBasis = "direct" | "calculated" | "estimated" | "single";

/** Per-book combined-price result. */
export interface BookQuote {
  book: string;
  /** Combined American odds, null when the book can't price the parlay. */
  americanOdds: number | null;
  /** Full-precision combined decimal odds (for comparison), null if unpriced. */
  decimalOdds: number | null;
  status: "priced" | "missing_leg" | "unavailable";
  /** Number of legs this book does not offer at the exact selection. */
  missingLegs: number;
  /** How the price was derived: injected direct quote vs. calculated/estimated. */
  basis: PricingBasis;
}

/** A note that another book offers the same market at a DIFFERENT line. */
export interface DifferentLineNote {
  legId: string;
  book: string;
  line: number | null;
  odds: number;
}

/** Per-leg staleness / availability status vs. the current board/snapshots. */
export type LegStatus =
  | "ok"
  | "line_changed"
  | "unavailable"
  | "stale"
  /** Prop leg whose event props were never fetched → cannot be re-verified. */
  | "unverified";

export interface LegState {
  legId: string;
  status: LegStatus;
  /** For line_changed: the line the book currently shows. */
  currentLine?: number | null;
  /** For line_changed: the odds the book currently shows. */
  currentOdds?: number | null;
  /** For stale: age of the leg's price in whole minutes. */
  ageMinutes?: number | null;
}

export interface WagerResult {
  wager: number;
  /** Potential profit at the displayed combined odds (null if unpriced). */
  profit: number | null;
  /** Potential total payout (stake + profit), null if unpriced. */
  payout: number | null;
}

export interface PricedParlay {
  legs: ParlayLeg[];
  legCount: number;
  sameGame: boolean;
  /** Books in fixed display order with their combined-price status. */
  quotes: BookQuote[];
  /** The best (most favorable) priced book, or null if none can price it. */
  bestBook: BookQuote | null;
  /** SGP → estimated; standard → calculated; overridden to direct per book. */
  basis: PricingBasis;
  differentLineNotes: DifferentLineNote[];
  legStates: LegState[];
  /** True if any leg is stale/line-changed/unavailable. */
  hasWarnings: boolean;
}

/** Options controlling pricing (direct-quote seam + stale detection). */
export interface PriceOptions {
  /** Injected direct sportsbook quotes (authoritative when present + valid). */
  directQuotes?: DirectQuoteMap;
  /** Current board, used to detect line changes / removed markets. */
  board?: WeeklyBoard | null;
  /** Already-fetched per-event prop payloads (for cross-book prop pricing). */
  propSnapshots?: PropSnapshotMap;
  /** Freshness threshold (hours) for the stale-age warning. */
  freshnessThresholdHours?: number | null;
  /** Reference "now" (ms) for stale-age math; defaults to Date.now(). */
  now?: number;
}

/** One current price for an exact selection at a book (from the index). */
interface IndexEntry {
  odds: number;
  line: number | null;
  lastUpdated: string | null;
}

/**
 * Exact-selection price index built from the already-fetched board + prop
 * snapshots. Keyed by the full leg identity (which includes book + line), so a
 * lookup succeeds ONLY when a book currently offers that exact selection.
 */
type QuoteIndex = Map<string, IndexEntry>;

/**
 * Price a parlay across all four books. Pure — no fetching, no mutation.
 */
export function priceParlay(
  legs: ParlayLeg[],
  options: PriceOptions = {},
): PricedParlay {
  const sameGame = isSameGame(legs);
  const singleLeg = legs.length === 1;
  const direct = options.directQuotes ?? {};
  const now = options.now ?? Date.now();

  // Build the exact-selection index from CURRENT data (board + prop snapshots),
  // then seed each leg's OWN-book snapshot as a fallback so the book the user
  // picked from is priceable even before/without a board refresh.
  //
  // CRITICAL (stale-seed guard): only seed when the live data has NO entry at
  // all for the leg's own (event, market, side, book). If a live entry EXISTS
  // at any line, the source book's line has simply moved — the exact line is
  // gone, so the leg is a missing leg / line_changed and we must NEVER
  // resurrect the withdrawn odds by seeding the old snapshot.
  const board = options.board ?? null;
  const propSnapshots = options.propSnapshots ?? {};
  const index = buildQuoteIndex(board, propSnapshots);
  for (const leg of legs) {
    const key = legKeyForBook(leg, leg.book);
    if (index.has(key)) continue;
    if (liveHasAnyLineForLegBook(leg, board, propSnapshots)) continue; // line moved → don't seed
    index.set(key, { odds: leg.odds, line: leg.line ?? null, lastUpdated: leg.lastUpdated });
  }

  // The canonical hash of the current slip — direct quotes must bind to this.
  const legsKey = legsKeyOf(legs);

  const quotes: BookQuote[] = PARLAY_BOOKS.map((book) =>
    quoteForBook(String(book), legs, index, direct[String(book)], sameGame, legsKey),
  );

  const bestBook = pickBestBook(quotes);

  // Panel-level basis: a single leg is NOT a parlay; if the best priced book
  // used a valid direct quote → "direct"; else SGP → estimated, else calculated.
  let basis: PricingBasis = singleLeg
    ? "single"
    : sameGame
      ? "estimated"
      : "calculated";
  if (bestBook && bestBook.basis === "direct") basis = "direct";

  const legStates = legs.map((leg) =>
    legStateFor(
      leg,
      board,
      propSnapshots,
      index,
      options.freshnessThresholdHours ?? null,
      now,
    ),
  );

  const differentLineNotes = collectDifferentLineNotes(legs, board, propSnapshots);

  const hasWarnings = legStates.some((s) => s.status !== "ok");

  return {
    legs,
    legCount: legs.length,
    sameGame,
    quotes,
    bestBook,
    basis,
    differentLineNotes,
    legStates,
    hasWarnings,
  };
}

/**
 * Build the exact-selection price index. Every present book price for every
 * game-market side and every prop side becomes an entry keyed by the SAME
 * identity string the legs use — so an index hit means "this book currently
 * offers this exact selection at this exact line".
 */
function buildQuoteIndex(
  board: WeeklyBoard | null,
  propSnapshots: PropSnapshotMap,
): QuoteIndex {
  const index: QuoteIndex = new Map();

  const addSide = (
    eventId: string,
    marketKey: string,
    opts: { isPlayerProp: boolean; providerPlayerId: string | null; playerName: string | null },
    side: { side: string; books: { book: string | number; line?: number | null; odds: number; lastUpdated?: string | null }[] },
  ) => {
    for (const price of side.books ?? []) {
      const line = price.line ?? null;
      const key = identityOf({
        eventId,
        marketKey,
        selection: side.side,
        isPlayerProp: opts.isPlayerProp,
        providerPlayerId: opts.providerPlayerId,
        playerName: opts.playerName,
        line,
        book: String(price.book).toLowerCase(),
      });
      index.set(key, {
        odds: price.odds,
        line,
        lastUpdated: price.lastUpdated ?? null,
      });
    }
  };

  for (const event of board?.events ?? []) {
    const markets = event.markets ?? {};
    for (const marketKey of ["moneyline", "spread", "total"] as const) {
      const market = markets[marketKey];
      for (const side of market?.sides ?? []) {
        addSide(event.eventId, marketKey, { isPlayerProp: false, providerPlayerId: null, playerName: null }, side);
      }
    }
  }

  for (const eventId of Object.keys(propSnapshots)) {
    const snap = propSnapshots[eventId];
    if (!snap) continue;
    for (const player of snap.players ?? []) {
      for (const market of player.markets ?? []) {
        for (const side of market.sides ?? []) {
          addSide(
            snap.eventId,
            market.marketKey,
            { isPlayerProp: true, providerPlayerId: player.playerId ?? null, playerName: player.playerName ?? null },
            side,
          );
        }
      }
    }
  }

  return index;
}

/** The identity of a leg AS IF taken from a specific book (for index lookup). */
function legKeyForBook(leg: ParlayLeg, book: string): string {
  return identityOf({
    eventId: leg.eventId,
    marketKey: leg.marketKey,
    selection: leg.selection,
    isPlayerProp: legIsProp(leg),
    providerPlayerId: leg.providerPlayerId,
    playerName: leg.playerName,
    line: leg.line,
    book: book.toLowerCase(),
  });
}

/** Authoritative prop flag: explicit isPlayerProp, else legacy id-based infer. */
function legIsProp(leg: ParlayLeg): boolean {
  return leg.isPlayerProp ?? leg.providerPlayerId != null;
}

/**
 * Whether the live board/props data contains ANY entry (at any line) for a
 * leg's own (event, market, side, book). Used to decide whether the own-book
 * snapshot may be seeded: if a live entry exists, the exact line is simply
 * gone (missing/line_changed) and we must NOT resurrect the withdrawn odds.
 */
function liveHasAnyLineForLegBook(
  leg: ParlayLeg,
  board: WeeklyBoard | null,
  propSnapshots: PropSnapshotMap,
): boolean {
  const bookLc = leg.book.toLowerCase();
  return sideBooksFor(leg, board, propSnapshots).some(
    (b) => String(b.book).toLowerCase() === bookLc,
  );
}

/**
 * Validate an injected direct quote against the book being priced and the
 * current slip. A quote is trusted ONLY when: it targets THIS book, its odds
 * are a finite non-zero American number, its quoteType matches the parlay
 * classification (sgp iff same-game), and its legsKey binds to the CURRENT leg
 * set. Anything else → the quote is ignored (fall back to calculated).
 */
function directQuoteIsValid(
  quote: DirectQuote,
  book: string,
  sameGame: boolean,
  legsKey: string,
): boolean {
  if (String(quote.book).toLowerCase() !== book.toLowerCase()) return false;
  if (quote.status !== "quoted") return false;
  if (quote.odds == null || !Number.isFinite(quote.odds) || quote.odds === 0) {
    return false;
  }
  const expectedType = sameGame ? "sgp" : "parlay";
  if (quote.quoteType !== expectedType) return false;
  // Bind to the exact combination. A quote with no legsKey cannot be verified.
  if (quote.legsKey == null || quote.legsKey !== legsKey) return false;
  return true;
}

/** Combined price for ONE book across all legs, discovered from the index. */
function quoteForBook(
  book: string,
  legs: ParlayLeg[],
  index: QuoteIndex,
  directQuote: DirectQuote | undefined,
  sameGame: boolean,
  legsKey: string,
): BookQuote {
  const calcBasis: PricingBasis =
    legs.length === 1 ? "single" : sameGame ? "estimated" : "calculated";

  if (legs.length === 0) {
    return {
      book,
      americanOdds: null,
      decimalOdds: null,
      status: "unavailable",
      missingLegs: 0,
      basis: calcBasis,
    };
  }

  // Validated direct sportsbook quote OVERRIDES the calculated price. We NEVER
  // fabricate a direct quote, and never label a non-validated price "direct".
  if (directQuote && directQuoteIsValid(directQuote, book, sameGame, legsKey)) {
    const odds = directQuote.odds as number;
    return {
      book,
      americanOdds: odds,
      decimalOdds: americanToDecimal(odds),
      status: "priced",
      missingLegs: 0,
      basis: "direct",
    };
  }
  // An explicit "unavailable"/"unsupported" (validly targeting this book) marks
  // the book unavailable — but only when it binds to the current combination
  // AND its quoteType matches the parlay classification. A wrong-type quote is
  // ignored entirely (it can't be trusted to describe THIS combination).
  const expectedType = sameGame ? "sgp" : "parlay";
  if (
    directQuote &&
    String(directQuote.book).toLowerCase() === book.toLowerCase() &&
    (directQuote.status === "unavailable" || directQuote.status === "unsupported") &&
    directQuote.quoteType === expectedType &&
    directQuote.legsKey === legsKey
  ) {
    return {
      book,
      americanOdds: null,
      decimalOdds: null,
      status: "unavailable",
      missingLegs: 0,
      basis: calcBasis,
    };
  }

  // Cross-book exact matching: this book prices the parlay iff the index has it
  // at EVERY leg's exact selection (same line). Use THIS book's CURRENT odds.
  let missing = 0;
  let decimal = 1;
  for (const leg of legs) {
    const entry = index.get(legKeyForBook(leg, book));
    if (!entry) {
      missing++;
      continue;
    }
    const d = americanToDecimal(entry.odds);
    if (Number.isNaN(d)) {
      missing++;
    } else {
      decimal *= d;
    }
  }

  if (missing > 0) {
    return {
      book,
      americanOdds: null,
      decimalOdds: null,
      status: "missing_leg",
      missingLegs: missing,
      basis: calcBasis,
    };
  }

  return {
    book,
    americanOdds: decimalToAmerican(decimal),
    decimalOdds: decimal,
    status: "priced",
    missingLegs: 0,
    basis: calcBasis,
  };
}

/** Highest combined DECIMAL price among priced books (never raw American). */
function pickBestBook(quotes: BookQuote[]): BookQuote | null {
  let best: BookQuote | null = null;
  for (const q of quotes) {
    if (q.status !== "priced" || q.decimalOdds == null) continue;
    if (!best || q.decimalOdds > (best.decimalOdds ?? -Infinity)) best = q;
  }
  return best;
}

/** Compute wager profit/payout from a combined American price. */
export function computeWager(
  americanOdds: number | null,
  wager: number,
): WagerResult {
  if (americanOdds == null || Number.isNaN(americanOdds) || wager <= 0) {
    return { wager, profit: null, payout: null };
  }
  const decimal = americanToDecimal(americanOdds);
  if (Number.isNaN(decimal)) return { wager, profit: null, payout: null };
  const payout = wager * decimal;
  return { wager, profit: payout - wager, payout };
}

// ---- Stale / line-change detection against current board + snapshots ----

function findEvent(board: WeeklyBoard, eventId: string): BoardEvent | undefined {
  return (board.events ?? []).find((e) => e.eventId === eventId);
}

function gameMarket(markets: EventMarkets, key: string) {
  if (key === "moneyline") return markets.moneyline ?? null;
  if (key === "spread") return markets.spread ?? null;
  if (key === "total") return markets.total ?? null;
  return null;
}

/**
 * The leg's OWN book's CURRENT price for the same market/side (ignoring line),
 * so we can detect a line/odds change. Returns:
 *   - { line, odds }  → the book still offers this market/side
 *   - "market_gone"   → the event/market/side or this book's price is gone
 *   - "unknown"       → we have no snapshot for this event (prop only)
 */
function currentSameSidePrice(
  leg: ParlayLeg,
  board: WeeklyBoard | null,
  propSnapshots: PropSnapshotMap,
): { line: number | null; odds: number } | "market_gone" | "unknown" {
  const bookLc = leg.book.toLowerCase();

  // Player-prop leg → look in the per-event snapshot. Uses the authoritative
  // isPlayerProp flag (NOT providerPlayerId != null) so null-ID props are
  // verified here and never fall into the game-leg path.
  if (legIsProp(leg)) {
    const snap = propSnapshots[leg.eventId];
    if (!snap) return "unknown";
    const player = (snap.players ?? []).find((p) => matchesPlayer(p, leg));
    if (!player) return "market_gone";
    const market = (player.markets ?? []).find((m) => m.marketKey === leg.marketKey);
    if (!market) return "market_gone";
    const side = (market.sides ?? []).find((s) => s.side === leg.selection);
    if (!side) return "market_gone";
    const price = (side.books ?? []).find(
      (b) => String(b.book).toLowerCase() === bookLc,
    );
    if (!price) return "market_gone";
    return { line: price.line ?? null, odds: price.odds };
  }

  // Game-market leg → look in the board.
  if (!board) return "unknown";
  const event = findEvent(board, leg.eventId);
  if (!event) return "market_gone";
  const market = gameMarket(event.markets ?? {}, leg.marketKey);
  if (!market) return "market_gone";
  const side = (market.sides ?? []).find((s) => s.side === leg.selection);
  if (!side) return "market_gone";
  const price = (side.books ?? []).find(
    (b) => String(b.book).toLowerCase() === bookLc,
  );
  if (!price) return "market_gone";
  return { line: price.line ?? null, odds: price.odds };
}

function legStateFor(
  leg: ParlayLeg,
  board: WeeklyBoard | null,
  propSnapshots: PropSnapshotMap,
  _index: QuoteIndex,
  freshnessThresholdHours: number | null,
  now: number,
): LegState {
  const stale = staleState(leg, freshnessThresholdHours, now);
  const current = currentSameSidePrice(leg, board, propSnapshots);

  if (current === "unknown") {
    // Prop leg with no snapshot → cannot be re-verified; report honestly.
    // A game leg with no board (not the real-app case) falls back to stale-age.
    if (legIsProp(leg)) {
      return { legId: leg.id, status: "unverified" };
    }
    return stale ?? { legId: leg.id, status: "ok" };
  }
  if (current === "market_gone") {
    return { legId: leg.id, status: "unavailable" };
  }

  const lineChanged =
    (current.line ?? null) !== (leg.line ?? null) || current.odds !== leg.odds;
  if (lineChanged) {
    return {
      legId: leg.id,
      status: "line_changed",
      currentLine: current.line,
      currentOdds: current.odds,
    };
  }

  return stale ?? { legId: leg.id, status: "ok" };
}

/** Stale-age warning when a leg's price is older than the freshness threshold. */
function staleState(
  leg: ParlayLeg,
  freshnessThresholdHours: number | null,
  now: number,
): LegState | null {
  if (!freshnessThresholdHours || freshnessThresholdHours <= 0) return null;
  if (!leg.lastUpdated) return null;
  const t = Date.parse(leg.lastUpdated);
  if (Number.isNaN(t)) return null;
  const ageMs = now - t;
  if (ageMs < freshnessThresholdHours * HOUR_MS) return null;
  return {
    legId: leg.id,
    status: "stale",
    ageMinutes: Math.round(ageMs / 60000),
  };
}

/** Match a snapshot player to a leg by id when present, else by name. */
function matchesPlayer(
  p: { playerId: string | null; playerName: string },
  leg: ParlayLeg,
): boolean {
  if (leg.providerPlayerId != null) {
    return (p.playerId ?? null) === leg.providerPlayerId;
  }
  // Null-ID prop → match on the stable playerName discriminator.
  return (p.playerId ?? null) === null && p.playerName === leg.playerName;
}

/** Resolve the current per-book prices for a leg's market/side (any line). */
function sideBooksFor(
  leg: ParlayLeg,
  board: WeeklyBoard | null,
  propSnapshots: PropSnapshotMap,
): { book: string | number; line?: number | null; odds: number }[] {
  if (legIsProp(leg)) {
    const snap = propSnapshots[leg.eventId];
    if (!snap) return [];
    const player = (snap.players ?? []).find((p) => matchesPlayer(p, leg));
    const market = (player?.markets ?? []).find((m) => m.marketKey === leg.marketKey);
    const side = (market?.sides ?? []).find((s) => s.side === leg.selection);
    return side?.books ?? [];
  }
  if (!board) return [];
  const event = findEvent(board, leg.eventId);
  if (!event) return [];
  const market = gameMarket(event.markets ?? {}, leg.marketKey);
  const side = (market?.sides ?? []).find((s) => s.side === leg.selection);
  return side?.books ?? [];
}

/**
 * For each leg, find OTHER books that offer the same market/selection at a
 * DIFFERENT line (informational — never substituted into the parlay price).
 * Covers both game legs (board) and prop legs (per-event snapshots).
 */
function collectDifferentLineNotes(
  legs: ParlayLeg[],
  board: WeeklyBoard | null,
  propSnapshots: PropSnapshotMap,
): DifferentLineNote[] {
  const notes: DifferentLineNote[] = [];
  for (const leg of legs) {
    for (const price of sideBooksFor(leg, board, propSnapshots)) {
      const sameBook = String(price.book).toLowerCase() === leg.book.toLowerCase();
      if (sameBook) continue;
      const priceLine = price.line ?? null;
      if (priceLine !== (leg.line ?? null)) {
        notes.push({
          legId: leg.id,
          book: String(price.book),
          line: priceLine,
          odds: price.odds,
        });
      }
    }
  }
  return notes;
}
