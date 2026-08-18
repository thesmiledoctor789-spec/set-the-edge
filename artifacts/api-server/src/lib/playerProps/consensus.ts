// Server-side consensus math for player-prop lines. Pure functions so they
// are unit-testable without a DB.

export interface BookLine {
  sportsbook: string;
  line: number;
  overOdds: number | null;
  underOdds: number | null;
  lastUpdated: string; // ISO
  source: string; // 'odds_api' | 'seed' | 'admin_upload'
}

export interface MarketConsensus {
  consensus: number; // median line across books
  best: number; // max line
  worst: number; // min line
  bookCount: number;
  books: BookLine[];
}

/**
 * Median of a list of numbers. For an even count, the average of the two
 * middle values. Assumes a non-empty array.
 */
export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Source-precedence tiers, highest priority first: live sportsbook data wins;
 * the workbook (admin_upload) is only a fallback; seed data is the last resort.
 * Consensus for a market is built from EXACTLY ONE tier so we never silently
 * mix stale workbook lines into a market that has live rows, and workbook lines
 * never override live data.
 *
 * SportsGameOdds ('sportsgameodds') is the PRODUCTION live tier and outranks
 * the (now dormant) Odds API tier. Both are "live" sources.
 */
export const SOURCE_PRECEDENCE = [
  "sportsgameodds",
  "odds_api",
  "bettingpros",
  "admin_upload",
  "seed",
] as const;
export type SourceTier = (typeof SOURCE_PRECEDENCE)[number];

/** Sources considered "live" sportsbook data (not workbook/seed fallback). */
export const LIVE_SOURCES = ["sportsgameodds", "odds_api"] as const;
const LIVE_SOURCE_SET = new Set<string>(LIVE_SOURCES);
export function isLiveSource(source: string): boolean {
  return LIVE_SOURCE_SET.has(source);
}

/**
 * Given all book lines for a single player+market (possibly from multiple
 * sources), keep only the highest-precedence source that is present. Returns
 * the surviving book lines and the winning tier. Unknown sources are treated
 * as the lowest priority (after seed) so they never shadow real data.
 */
export function selectSourceTier(books: BookLine[]): {
  tier: SourceTier | string | null;
  books: BookLine[];
} {
  if (books.length === 0) return { tier: null, books: [] };
  for (const tier of SOURCE_PRECEDENCE) {
    const kept = books.filter((b) => b.source === tier);
    if (kept.length > 0) return { tier, books: kept };
  }
  // No recognized tier present: fall back to whatever source appears first so
  // data is never dropped, but this should not happen in practice.
  const firstSource = books[0].source;
  return {
    tier: firstSource,
    books: books.filter((b) => b.source === firstSource),
  };
}

/**
 * Compute consensus/best/worst/bookCount for a set of book lines on a single
 * market, AFTER applying source precedence (single-tier only). `books` must be
 * non-empty. The returned `books` are only those from the winning tier.
 */
export function computeConsensus(books: BookLine[]): MarketConsensus {
  const { books: tierBooks } = selectSourceTier(books);
  const effective = tierBooks.length > 0 ? tierBooks : books;
  const lines = effective.map((b) => b.line);
  return {
    consensus: median(lines),
    best: Math.max(...lines),
    worst: Math.min(...lines),
    bookCount: effective.length,
    books: effective,
  };
}

export type SourceMode = "live" | "seed" | "mixed";

/**
 * Derive sourceMode from the set of row sources present:
 *   - only live ('sportsgameodds' and/or 'odds_api')      -> 'live'
 *   - only 'seed'                                          -> 'seed'
 *   - any 'admin_upload'/'bettingpros', or a live+seed mix -> 'mixed'
 *   - no rows                                              -> 'seed' (nothing live)
 *
 * 'bettingpros' is an AGGREGATOR (not a live sportsbook feed), so it is treated
 * like the workbook here: present -> 'mixed', never 'live'.
 */
export function deriveSourceMode(sources: Iterable<string>): SourceMode {
  const set = new Set(sources);
  const hasLive = [...set].some((s) => isLiveSource(s));
  const hasSeed = set.has("seed");
  const hasAggregator = set.has("admin_upload") || set.has("bettingpros");

  if (hasAggregator) return "mixed";
  if (hasLive && hasSeed) return "mixed";
  if (hasLive) return "live";
  return "seed";
}
