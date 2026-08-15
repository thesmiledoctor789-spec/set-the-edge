// Fantasy Point Calculator — pure math from raw projected stats + league
// scoring settings. Copied/adapted from
// artifacts/redraft/src/lib/scoring/fantasyPoints.ts. Nothing is hardcoded:
// every coefficient comes from the League object, so any scoring change
// re-values every player.
import type { League } from "@/lib/scoring/league";
import type { PartialProjectionStats } from "@/lib/scoring/types";

/** Yardage settings are "yards per point"; 0 means the category scores nothing. */
function yardagePoints(yards: number, yardsPerPoint: number): number {
  return yardsPerPoint > 0 ? yards / yardsPerPoint : 0;
}

/**
 * Calculates fantasy points for a (possibly partial) stat line under the
 * league's scoring. Stats that are ABSENT (undefined) are unavailable and
 * contribute nothing — they are NOT coerced to zero-scoring inputs (an absent
 * TD stat isn't "0 TDs"; it's simply unknown). A present `0` scores as a real
 * zero. `position` drives position-conditional rules (TE premium).
 */
export function calculateFantasyPoints(
  stats: PartialProjectionStats,
  league: League,
  position: string,
): number {
  const perReception =
    league.receptionPoints +
    (league.tePremium && position.toUpperCase() === "TE"
      ? league.tePremiumBonus
      : 0);

  const v = (n: number | undefined) => n ?? 0;

  return (
    yardagePoints(v(stats.passingYards), league.passingYards) +
    v(stats.passingTds) * league.passingTds +
    v(stats.interceptions) * league.interceptions +
    yardagePoints(v(stats.rushingYards), league.rushYards) +
    v(stats.rushingTds) * league.rushingTds +
    v(stats.receptions) * perReception +
    yardagePoints(v(stats.receivingYards), league.receivingYards) +
    v(stats.receivingTds) * league.receivingTds +
    v(stats.fumblesLost) * league.fumblesLost
  );
}
