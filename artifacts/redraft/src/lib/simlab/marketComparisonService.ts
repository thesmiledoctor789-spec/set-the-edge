import { PlayerAnalyticsRow } from "./playerAnalyticsService";

/**
 * MarketComparisonService — compares average simulated draft position
 * against Market ADP and flags divergence severity.
 */

export type DiffSeverity = "green" | "yellow" | "orange" | "red";

export interface MarketComparisonRow {
  playerId: string;
  name: string;
  position: string;
  adp: number;
  avgSimPick: number | null;
  /** avgSimPick - adp; positive = drafted later than market (underdrafted). */
  diff: number | null;
  absDiff: number | null;
  severity: DiffSeverity | null;
  timesDrafted: number;
}

export function diffSeverity(absDiff: number): DiffSeverity {
  if (absDiff < 2) return "green";
  if (absDiff < 5) return "yellow";
  if (absDiff < 10) return "orange";
  return "red";
}

export function buildMarketComparison(
  playerRows: PlayerAnalyticsRow[],
): MarketComparisonRow[] {
  return playerRows.map((row) => {
    if (row.avgPick === null) {
      return {
        playerId: row.playerId,
        name: row.name,
        position: row.position,
        adp: row.adp,
        avgSimPick: null,
        diff: null,
        absDiff: null,
        severity: null,
        timesDrafted: 0,
      };
    }
    const diff = row.avgPick - row.adp;
    return {
      playerId: row.playerId,
      name: row.name,
      position: row.position,
      adp: row.adp,
      avgSimPick: row.avgPick,
      diff,
      absDiff: Math.abs(diff),
      severity: diffSeverity(Math.abs(diff)),
      timesDrafted: row.timesDrafted,
    };
  });
}

/** Outlier detection: players whose |diff| exceeds a threshold. */
export function findOutliers(
  rows: MarketComparisonRow[],
  threshold: number,
): MarketComparisonRow[] {
  return rows
    .filter((r) => r.absDiff !== null && r.absDiff > threshold)
    .sort((a, b) => (b.absDiff ?? 0) - (a.absDiff ?? 0));
}
