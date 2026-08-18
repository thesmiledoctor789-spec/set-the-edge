// Parlay data model + leg identity for the Parlay Builder (Milestone 4).
//
// The ParlayEngine is a PURE frontend library that consumes the already-fetched
// normalized weekly data (board + props + discrepancy items). It does NOT open a
// second odds database and it does NOT poll a provider from the slip. Every leg
// is a snapshot of an EXACT sportsbook selection at the moment it was added.
//
// Leg identity (duplicate prevention + exact-selection matching):
//     eventId | marketKey | selection | providerPlayerId | line | book
// Same player, different markets = allowed. A different LINE is a DIFFERENT
// selection — never merged; other-line books are surfaced as "different line"
// notes, never substituted.

import { WEEKLY_BOOKS, type BookKey, type EventProps } from "../weeklyModels";

/**
 * Already-fetched per-event player-prop payloads, keyed by eventId. The slip
 * consumes these (captured when PlayerPropsPanel fetched them) so prop legs can
 * run the same current-line / removed-market / stale-age detection as game
 * legs — WITHOUT the slip issuing any new fetch. Absence of an entry means the
 * event's props were never fetched → the leg is reported "unverified".
 */
export type PropSnapshotMap = Partial<Record<string, EventProps>>;

/** One selected parlay leg — a snapshot of an exact book+line+price selection. */
export interface ParlayLeg {
  /** Stable identity key (see identityOf). */
  id: string;

  eventId: string;
  eventLabel: string;

  /** 'moneyline'|'spread'|'total' for game markets, else the prop market key. */
  marketKey: string;
  marketLabel: string;

  /**
   * True when this leg is a PLAYER PROP (set at add-time by PlayerPropsPanel /
   * discrepancy prop cards). This is the authoritative game-vs-prop
   * discriminator — the backend legitimately emits null providerPlayerId for
   * some props, so we must NOT infer prop-ness from providerPlayerId != null.
   */
  isPlayerProp: boolean;

  /** Present for player props. May be null even for a real prop. */
  providerPlayerId: string | null;
  playerName: string | null;

  /** 'over'|'under'|'home'|'away' or a freeform prop side. */
  selection: string;
  selectionLabel: string;

  /** Point line; null for moneyline. A different line = a different leg. */
  line: number | null;

  /** The American odds for THIS book's exact selection at add-time. */
  odds: number;

  /** The sportsbook this leg was taken from. */
  book: string;

  /** ISO timestamp for this book's price (falls back to response-level time). */
  lastUpdated: string | null;
}

/** The input needed to add a leg — id is derived. */
export type ParlayLegInput = Omit<ParlayLeg, "id">;

/** Direct sportsbook parlay/SGP quote (authoritative when present). */
export interface DirectQuote {
  book: string;
  /** American odds; null when the book can't price the combination. */
  odds: number | null;
  status: "quoted" | "missing_leg" | "unavailable" | "unsupported";
  quoteType: "parlay" | "sgp";
  timestamp: string | null;
  /**
   * Canonical hash of the exact leg-identity SET this quote was produced for
   * (see legsKeyOf). The engine binds the quote to the CURRENT slip: a quote is
   * only trusted when legsKey matches the current legs, so a stale quote from a
   * prior slip can never be presented as this slip's sportsbook price.
   */
  legsKey?: string | null;
}

/** Map of book → direct quote, injected into the engine when available. */
export type DirectQuoteMap = Partial<Record<string, DirectQuote>>;

/**
 * A canonical, order-independent hash of a set of leg identities. Two slips
 * with the same legs (in any order) produce the same key; adding/removing/
 * changing any leg changes the key. Used to bind a DirectQuote to the exact
 * combination it priced.
 */
export function legsKeyOf(
  legs: ReadonlyArray<{ id: string } | Parameters<typeof identityOf>[0]>,
): string {
  const ids = legs.map((l) =>
    "id" in l && typeof (l as { id?: unknown }).id === "string"
      ? (l as { id: string }).id
      : identityOf(l as Parameters<typeof identityOf>[0]),
  );
  return [...ids].sort().join(";;");
}

/**
 * Compute a leg's identity string. Duplicate prevention + exact-selection
 * matching both key off this. A null line renders as "-" (moneyline), distinct
 * from any numeric line, so O78.5 and O80.5 are different identities.
 */
export function identityOf(input: {
  eventId: string;
  marketKey: string;
  selection: string;
  providerPlayerId: string | null;
  line: number | null;
  book: string;
  /** Authoritative prop flag; defaults to providerPlayerId != null. */
  isPlayerProp?: boolean;
  /** Used as the prop discriminator when providerPlayerId is null. */
  playerName?: string | null;
}): string {
  const isProp = input.isPlayerProp ?? input.providerPlayerId != null;
  // Player segment: for props, a stable discriminator that survives null IDs
  // (falls back to playerName) and is namespaced so a null-ID prop can never
  // collide with a game leg (which uses a bare "-").
  const player = isProp
    ? `p:${input.providerPlayerId ?? input.playerName ?? "-"}`
    : "-";
  return [
    input.eventId,
    input.marketKey,
    input.selection,
    player,
    input.line == null ? "-" : String(input.line),
    input.book,
  ].join("|");
}

/** True when every leg belongs to the same event (Same-Game Parlay). */
export function isSameGame(legs: ParlayLeg[]): boolean {
  if (legs.length < 2) return false;
  const first = legs[0].eventId;
  return legs.every((l) => l.eventId === first);
}

/** The four books we compare, in fixed display order. */
export const PARLAY_BOOKS: readonly BookKey[] = WEEKLY_BOOKS;

/** The exact SGP disclaimer copy required by spec (do not alter). */
export const SGP_DISCLAIMER =
  "Estimated from individual market prices. Actual sportsbook SGP pricing may differ because sportsbooks account for correlation.";
