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
 * Compute consensus/best/worst/bookCount for a set of book lines on a single
 * market. `books` must be non-empty.
 */
export function computeConsensus(books: BookLine[]): MarketConsensus {
  const lines = books.map((b) => b.line);
  return {
    consensus: median(lines),
    best: Math.max(...lines),
    worst: Math.min(...lines),
    bookCount: books.length,
    books,
  };
}

export type SourceMode = "live" | "seed" | "mixed";

/**
 * Derive sourceMode from the set of row sources present:
 *   - only 'seed'                         -> 'seed'
 *   - only 'odds_api'                     -> 'live'
 *   - any 'admin_upload', or a mix        -> 'mixed'
 *   - no rows                             -> 'seed' (nothing live)
 */
export function deriveSourceMode(sources: Iterable<string>): SourceMode {
  const set = new Set(sources);
  const hasLive = set.has("odds_api");
  const hasSeed = set.has("seed");
  const hasAdmin = set.has("admin_upload");

  if (hasAdmin) return "mixed";
  if (hasLive && hasSeed) return "mixed";
  if (hasLive) return "live";
  return "seed";
}
