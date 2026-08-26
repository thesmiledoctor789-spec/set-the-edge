// Weekly sportsbook odds — the API CONTRACT for the Vegas Value THIS WEEK tab.
// GET /api/weekly-odds/board and GET /api/weekly-odds/events/:eventId/props.
//
// This is WEEKLY-scoped sportsbook data (moneyline/spread/total + player
// props). It is a completely separate scope from the season-long
// projection/ranking/ADP pipeline — a weekly line must NEVER enter a
// season-long calculation. All newer fields are treated defensively (optional)
// so a legacy/partial response never crashes the UI. We never fabricate a
// missing book: absent books are simply omitted from a side's books[] array
// and rendered as "—/Unavailable".

/** The four sportsbooks we display, in fixed order. Never auto-add others. */
export const WEEKLY_BOOKS = [
  "betmgm",
  "draftkings",
  "bet365",
  "fanduel",
] as const;
export type BookKey = (typeof WEEKLY_BOOKS)[number];

export const BOOK_LABELS: Record<BookKey, string> = {
  betmgm: "BetMGM",
  draftkings: "DraftKings",
  bet365: "bet365",
  fanduel: "FanDuel",
};

export type BoardStatus =
  | "live"
  | "stale"
  | "unavailable"
  | "rate_limited"
  | "budget_exhausted"
  | "error";

/** Per-book availability summary for the weekly status indicator. */
export interface WeeklyBookStatus {
  key: BookKey | string;
  available: boolean;
  marketCount: number;
}

/** A single book's price for a side. line is null for moneyline. */
export interface BookPrice {
  book: BookKey | string;
  /** Point/line value; null or absent for moneyline. */
  line?: number | null;
  odds: number;
  /**
   * ISO timestamp of when this book's price was last fetched. Additive field
   * (Milestone 4): consumed defensively — callers fall back to the board/props
   * response-level lastSuccessfulUpdate when absent, so a legacy response that
   * omits it never blocks the parlay slip.
   */
  lastUpdated?: string | null;
}

/** One side of a market with its per-book prices + the pre-computed best book. */
export interface MarketSide {
  /** 'away'|'home' for ML/spread, 'over'|'under' for total, freeform for props. */
  side: string;
  books: BookPrice[];
  /** Backend-provided best book for this side (may be null when ambiguous). */
  bestBook?: string | null;
}

export interface Market {
  sides: MarketSide[];
}

export interface EventMarkets {
  moneyline?: Market | null;
  spread?: Market | null;
  total?: Market | null;
}

export interface BoardEvent {
  eventId: string;
  startsAt: string;
  homeTeam: string;
  awayTeam: string;
  week?: number | null;
  markets: EventMarkets;
  playerPropsAvailable: boolean;
}

export interface WeeklyBoard {
  season: number;
  week: number | null;
  weekLabel: string | null;
  status: BoardStatus;
  lastSuccessfulUpdate: string | null;
  statusNote: string | null;
  books: WeeklyBookStatus[];
  eventCount: number;
  events: BoardEvent[];
}

// ---- Player props (lazy per-event) --------------------------------------

export type PropCategory = "passing" | "rushing" | "receiving" | "other";

export interface PropMarket {
  marketKey: string;
  label: string;
  sides: MarketSide[];
}

export interface PropPlayer {
  playerName: string;
  playerId: string | null;
  category: PropCategory | string;
  markets: PropMarket[];
}

export interface EventProps {
  eventId: string;
  homeTeam: string;
  awayTeam: string;
  startsAt: string;
  lastSuccessfulUpdate: string | null;
  players: PropPlayer[];
}

// ---- Helpers ------------------------------------------------------------

/** Human category labels; only rendered for categories that actually exist. */
export const CATEGORY_LABELS: Record<string, string> = {
  passing: "Passing",
  rushing: "Rushing",
  receiving: "Receiving",
  other: "Other",
};

/** True when the board should be treated as showing genuinely LIVE data. */
export function isLive(board: WeeklyBoard | null): boolean {
  return board?.status === "live";
}

/**
 * Whether the board has any games to show. Distinct from "no live data" — a
 * board can be live but empty (off-week) or unavailable with a note.
 */
export function hasEvents(board: WeeklyBoard | null): boolean {
  return Boolean(board && board.events && board.events.length > 0);
}
