// Sportsbook availability status — the API CONTRACT for
// GET /api/player-props/status. INFORMATIONAL only: this surfaces which books
// currently have live season props (and how many player markets), so the UI
// can honestly show a "MARKET DATA" strip. It never feeds projections,
// rankings, ADP, or the Draft Profile.

/**
 * Season-long data source for a book. "bettingpros" is a data
 * source/aggregator (NOT a sportsbook); "sportsgameodds" is the live provider;
 * "workbook" is the manual fallback dataset; null/undefined means no
 * season-long source is available for that book.
 */
export type SeasonSource = "sportsgameodds" | "bettingpros" | "workbook";

/** Per-book availability line. */
export interface BookStatus {
  /** Stable book key (e.g. "betmgm", "draftkings", "bet365", "fanduel"). */
  key: string;
  /** Human display name. */
  title: string;
  /** True when this book currently has live season props. */
  available: boolean;
  /** Number of live market rows (fine-grained; optional). */
  liveRowCount?: number;
  /**
   * Number of distinct players with live markets for this book. Backend is
   * adding this — treat missing/undefined defensively (render "—"/omit count).
   */
  livePlayerCount?: number;
  /** ISO timestamp of this book's last successful update, if any. */
  lastUpdated?: string | null;
  /** Optional per-book note (e.g. why unavailable). */
  note?: string | null;
  /**
   * Season-long source for this book. Optional/defensive — legacy responses
   * omit it, in which case the UI falls back to its prior availability-based
   * behavior.
   */
  seasonSource?: SeasonSource | null;
  /** True when this book's season-long source is a LIVE feed (SGO). */
  seasonSourceIsLive?: boolean;
}

/** Full status response. */
export interface PropsStatusResponse {
  /** Feed-level last update (ISO). */
  lastUpdated?: string | null;
  /** True when the live sportsbook provider is reachable/serving. */
  providerAvailable: boolean;
  /**
   * Live provider display name (e.g. "SportsGameOdds"). Optional/defensive —
   * older responses may omit it, so the UI falls back to a generic label.
   */
  providerName?: string | null;
  /** Optional provider-level note (e.g. workbook fallback reason). */
  providerNote?: string | null;
  /**
   * Human season-long source line (e.g. "Season-long source: BettingPros").
   * Optional/defensive — shown verbatim when present.
   */
  seasonSourceLabel?: string | null;
  /** Book keys the backend is configured to poll. */
  registeredBooks?: string[];
  /** Per-book availability lines. */
  books: BookStatus[];
}

/**
 * The four books we always display, in a fixed order, even if the response
 * omits one — an omitted book renders as Unavailable rather than disappearing.
 */
export const DISPLAY_BOOKS: { key: string; title: string }[] = [
  { key: "betmgm", title: "BetMGM" },
  { key: "draftkings", title: "DraftKings" },
  { key: "bet365", title: "bet365" },
  { key: "fanduel", title: "FanDuel" },
];

/**
 * True when at least one book has an ACTIVE season-long source — either
 * BettingPros or a live feed. When true, the strip shows a neutral
 * season-long-source line instead of the scary workbook-fallback banner.
 */
export function hasActiveSeasonSource(
  status: PropsStatusResponse | null,
): boolean {
  if (!status?.books) return false;
  return status.books.some(
    (b) =>
      b.seasonSource === "bettingpros" ||
      b.seasonSource === "sportsgameodds" ||
      b.seasonSourceIsLive === true,
  );
}

/**
 * True when no book has live season props (workbook-fallback situation).
 * NOTE: this is the legacy signal used only when the response carries no
 * season-source fields; the strip prefers hasActiveSeasonSource() first.
 */
export function isWorkbookFallback(status: PropsStatusResponse | null): boolean {
  if (!status) return true;
  if (status.providerAvailable === false) return true;
  return !status.books?.some((b) => b.available);
}
