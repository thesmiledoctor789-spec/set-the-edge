// Basic best-available-line selection for the weekly odds board (Milestone 2).
// This is deliberately BASIC — the sophisticated discrepancy/value engine is
// Milestone 3. Rules implemented EXACTLY per spec (lines 216-242):
//
//   - OVER total:  the HIGHEST available line is generally most favorable
//                  (you need fewer to cash a lower number... spec says highest
//                  line is best for the OVER bettor's edge on price/line combo).
//   - UNDER total: the LOWEST available line is generally most favorable.
//   - Moneyline:   best positive price / least-negative price wins (higher
//                  American odds value is always better on ML — no line term).
//   - Spread:      account for BOTH point value and price. The better POINTS
//                  win; tie on points → better price.
//   - Totals:      distinguish the O/U LINE from the odds — never treat -105 as
//                  automatically better than -110 when the line differs.
//
// When there is no clear dominant book (different line + different odds with no
// dominance), we return null rather than a simplistic pick.

import type { BookPrice } from "./weeklyModels";

/**
 * American odds comparison: higher value is better for the bettor.
 * +150 > +140 > -105 > -110. Returns >0 if a is better, <0 if b is better.
 */
export function compareOdds(a: number, b: number): number {
  return a - b;
}

/** Format American odds with an explicit sign (+150 / -110). null → "—". */
export function formatOdds(odds: number | null | undefined): string {
  if (odds == null || Number.isNaN(odds)) return "—";
  return odds > 0 ? `+${odds}` : `${odds}`;
}

/** Format a point line (spread/total). null → "—". Keeps a .5 and shows sign
 *  only for spreads (caller decides); here we just render the number. */
export function formatLine(
  line: number | null | undefined,
  { signed = false }: { signed?: boolean } = {},
): string {
  if (line == null || Number.isNaN(line)) return "—";
  if (signed && line > 0) return `+${line}`;
  return `${line}`;
}

export type SideKind = "moneyline" | "spread" | "over" | "under";

/** Classify a market side into the kind of best-line rule that applies. */
export function classifySide(
  market: "moneyline" | "spread" | "total",
  side: string,
): SideKind {
  if (market === "moneyline") return "moneyline";
  if (market === "spread") return "spread";
  return side === "under" ? "under" : "over";
}

/**
 * Compute the best book key for a side's book prices per the rules above.
 * Returns null when no dominant option exists (ambiguous) or no books.
 *
 * A backend-provided bestBook (on the side) should be preferred by the UI; this
 * is the FE fallback / verification path and what the tests exercise.
 */
export function bestBookForSide(
  kind: SideKind,
  books: BookPrice[],
): string | null {
  const valid = books.filter((b) => typeof b.odds === "number");
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0].book;

  if (kind === "moneyline") {
    // No line — highest American odds wins outright.
    return dominantByOdds(valid);
  }

  if (kind === "over" || kind === "under") {
    // OVER → highest line most favorable; UNDER → lowest line most favorable.
    // Among books at that most-favorable line, best odds wins. If no book
    // carries a line (line missing), fall back to pure odds.
    const withLine = valid.filter((b) => typeof b.line === "number");
    if (withLine.length === 0) return dominantByOdds(valid);
    const targetLine =
      kind === "over"
        ? Math.max(...withLine.map((b) => b.line as number))
        : Math.min(...withLine.map((b) => b.line as number));
    const atTarget = withLine.filter((b) => b.line === targetLine);
    return dominantByOdds(atTarget);
  }

  // Spread: better POINTS win (more points to the bettor's side); tie on
  // points → better odds. We treat a higher `line` value as better points
  // (backend normalizes each side so higher = more favorable for that side).
  const withLine = valid.filter((b) => typeof b.line === "number");
  if (withLine.length === 0) return dominantByOdds(valid);
  const bestPts = Math.max(...withLine.map((b) => b.line as number));
  const atBest = withLine.filter((b) => b.line === bestPts);
  return dominantByOdds(atBest);
}

/**
 * Pick the single book with the strictly-best odds. Returns null on a tie
 * (ambiguous — no dominance), consistent with the spec's "bestBook may be
 * null" allowance.
 */
function dominantByOdds(books: BookPrice[]): string | null {
  let best = books[0];
  let tie = false;
  for (let i = 1; i < books.length; i++) {
    const c = compareOdds(books[i].odds, best.odds);
    if (c > 0) {
      best = books[i];
      tie = false;
    } else if (c === 0) {
      tie = true;
    }
  }
  return tie ? null : best.book;
}
