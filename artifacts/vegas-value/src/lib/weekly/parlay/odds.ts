// American ↔ decimal odds conversions for the Parlay Engine. PURE math, no
// React, no rounding of intermediate values — callers keep full-precision
// decimal odds through the multiply step and only format at the very end.

/**
 * Convert American odds to decimal odds (full precision, no rounding).
 *   +150 → 2.5   -110 → 1.9090909…
 * Returns NaN for a 0 / non-finite input (invalid American price).
 */
export function americanToDecimal(american: number): number {
  if (!Number.isFinite(american) || american === 0) return NaN;
  return american > 0 ? 1 + american / 100 : 1 + 100 / -american;
}

/**
 * Convert decimal odds back to American odds. Rounds to the nearest whole
 * American number only at this final display step. Decimal <= 1 is invalid.
 *   2.5 → +150   1.909… → -110
 */
export function decimalToAmerican(decimal: number): number {
  if (!Number.isFinite(decimal) || decimal <= 1) return NaN;
  if (decimal >= 2) {
    return Math.round((decimal - 1) * 100);
  }
  return Math.round(-100 / (decimal - 1));
}

/** Implied probability from decimal odds (1 / decimal). */
export function impliedProbability(decimal: number): number {
  if (!Number.isFinite(decimal) || decimal <= 0) return NaN;
  return 1 / decimal;
}

/**
 * Compare two American prices from the bettor's perspective. Returns >0 when a
 * is the better (more favorable) price, <0 when b is better, 0 when equal.
 * Uses decimal odds so +125 > +110 and -105 > -115 are both handled correctly
 * — NEVER a raw numeric magnitude comparison.
 *   compareAmerican(+125, +110) > 0
 *   compareAmerican(-105, -115) > 0
 *   compareAmerican(-110, -120) > 0
 */
export function compareAmerican(a: number, b: number): number {
  const da = americanToDecimal(a);
  const db = americanToDecimal(b);
  if (Number.isNaN(da) && Number.isNaN(db)) return 0;
  if (Number.isNaN(da)) return -1;
  if (Number.isNaN(db)) return 1;
  return da - db;
}

/** Format an American price with an explicit sign. NaN/null → "—". */
export function formatAmerican(american: number | null | undefined): string {
  if (american == null || Number.isNaN(american)) return "-";
  return american > 0 ? `+${american}` : `${american}`;
}
