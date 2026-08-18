// Sportsbook Discrepancy Engine — the API CONTRACT for the Vegas Value
// "Top 10 Market Discrepancies" panel on the THIS WEEK view (Milestone 3).
//
//   GET /api/weekly-odds/discrepancies
//       ?category=all|game|passing|rushing|receiving|other
//       &type=all|line|price
//       &book=all|draftkings|betmgm|fanduel|bet365
//       &limit=10
//
// The BACKEND owns ALL scoring/normalization/consensus math (median line,
// normalized 0-100 score, minimum-two-book requirement, stale detection). The
// engine contains NO UI logic; the UI here only RENDERS its structured output.
//
// This is WEEKLY-scoped sportsbook data — a discrepancy item must NEVER enter a
// season-long calculation. All fields are treated defensively (optional/nullable)
// so a legacy/partial response never crashes the UI. Missing books are simply
// absent from an item's books[] array and rendered as "Unavailable" — we NEVER
// fabricate a zero. Neutral language ONLY (no "value"/"lock"/"best bet").

import type { BoardStatus } from "./weeklyModels";

export type DiscrepancyCategory =
  | "game"
  | "passing"
  | "rushing"
  | "receiving"
  | "other";

export type DiscrepancyType = "line" | "price" | "both";

export type MarketClass = "game" | "player_prop";

export type Selection = "over" | "under" | "home" | "away";

/** One book's contribution to a discrepancy item. line is null for moneyline. */
export interface DiscrepancyBook {
  book: string;
  line?: number | null;
  odds: number;
  lastUpdated?: string | null;
}

/** A best/worst price reference (line-aware; the whole ref is null if ambiguous). */
export interface PriceRef {
  book: string;
  line?: number | null;
  odds: number;
}

/** The high/low line envelope for a numerical-line market. */
export interface LineRange {
  low: number;
  high: number;
  spread: number;
}

export interface DiscrepancyItem {
  id: string;
  eventId: string;
  eventLabel: string;
  startsAt?: string | null;

  marketKey: string;
  marketLabel: string;
  marketClass: MarketClass;
  category: DiscrepancyCategory;

  playerName?: string | null;
  providerPlayerId?: string | null;

  selection: Selection;
  selectionLabel: string;

  consensusLine?: number | null;
  lineRange?: LineRange | null;
  highestLineBook?: string | null;
  lowestLineBook?: string | null;

  bestPrice?: PriceRef | null;
  worstPrice?: PriceRef | null;

  books: DiscrepancyBook[];
  bookCount: number;

  lineDiscrepancy?: number | null;
  priceDiscrepancy?: number | null;
  normalizedScore: number;
  discrepancyType: DiscrepancyType;

  staleWarning: boolean;
  lastUpdated?: string | null;
}

export interface DiscrepancyResponse {
  season: number;
  week: number | null;
  weekLabel: string | null;
  status: BoardStatus;
  statusNote: string | null;
  lastSuccessfulUpdate: string | null;
  /** Centralized freshness threshold (hours) — surfaced for honest UI copy. */
  freshnessThresholdHours?: number | null;
  items: DiscrepancyItem[];
}

// ---- Filters ------------------------------------------------------------

export interface DiscrepancyFilters {
  category: "all" | DiscrepancyCategory;
  type: "all" | "line" | "price";
  book: "all" | DiscrepancyBookKey;
}

/** Book keys accepted by the ?book= filter (bet365 may return empty). */
export type DiscrepancyBookKey =
  | "draftkings"
  | "betmgm"
  | "fanduel"
  | "bet365";

export const DEFAULT_DISCREPANCY_FILTERS: DiscrepancyFilters = {
  category: "all",
  type: "all",
  book: "all",
};

export const DEFAULT_DISCREPANCY_LIMIT = 10;

/** Category filter options, in display order. */
export const CATEGORY_FILTER_OPTIONS: {
  value: DiscrepancyFilters["category"];
  label: string;
}[] = [
  { value: "all", label: "All" },
  { value: "game", label: "Game" },
  { value: "passing", label: "Passing" },
  { value: "rushing", label: "Rushing" },
  { value: "receiving", label: "Receiving" },
  { value: "other", label: "Other" },
];

/** Type filter options, in display order. Neutral language only. */
export const TYPE_FILTER_OPTIONS: {
  value: DiscrepancyFilters["type"];
  label: string;
}[] = [
  { value: "all", label: "All" },
  { value: "line", label: "Line" },
  { value: "price", label: "Price" },
];

/** Sportsbook filter options. bet365 is shown but may return empty. */
export const BOOK_FILTER_OPTIONS: {
  value: DiscrepancyFilters["book"];
  label: string;
}[] = [
  { value: "all", label: "All Books" },
  { value: "draftkings", label: "DraftKings" },
  { value: "betmgm", label: "BetMGM" },
  { value: "fanduel", label: "FanDuel" },
  { value: "bet365", label: "bet365" },
];

// ---- Helpers ------------------------------------------------------------

/** Neutral human label for a discrepancy type badge. */
export const TYPE_LABELS: Record<DiscrepancyType, string> = {
  line: "Line discrepancy",
  price: "Price discrepancy",
  both: "Line & price discrepancy",
};

/** Build a query string from the current filters + limit (server-side filtering). */
export function buildDiscrepancyQuery(
  filters: DiscrepancyFilters,
  limit = DEFAULT_DISCREPANCY_LIMIT,
): string {
  const params = new URLSearchParams();
  params.set("category", filters.category);
  params.set("type", filters.type);
  params.set("book", filters.book);
  params.set("limit", String(limit));
  return params.toString();
}

/** Whether the response has any ranked discrepancies to show. */
export function hasDiscrepancies(res: DiscrepancyResponse | null): boolean {
  return Boolean(res && res.items && res.items.length > 0);
}

/**
 * A navigation target emitted when a discrepancy card is clicked. The weekly
 * board consumes this to scroll to + expand the corresponding game and
 * highlight the relevant market (opening the props panel for player props).
 */
export interface DiscrepancyNavTarget {
  eventId: string;
  marketClass: MarketClass;
  /** Game-market key ('moneyline'|'spread'|'total') OR a prop market key. */
  marketKey: string;
  /** Present for player-prop discrepancies. */
  playerName?: string | null;
}

/** Map a discrepancy item to a board navigation target. */
export function navTargetFor(item: DiscrepancyItem): DiscrepancyNavTarget {
  return {
    eventId: item.eventId,
    marketClass: item.marketClass,
    marketKey: item.marketKey,
    playerName: item.playerName ?? null,
  };
}
