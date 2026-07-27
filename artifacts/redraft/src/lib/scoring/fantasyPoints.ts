// Fantasy Point Calculator — pure math from raw projected stats + league
// scoring settings. Nothing is hardcoded: every coefficient comes from the
// League object, so any scoring change re-values every player.
import type { League } from "@/lib/league";
import type { ProjectionStats } from "@/lib/projections/types";

/** Yardage settings are "yards per point"; 0 means the category scores nothing. */
function yardagePoints(yards: number, yardsPerPoint: number): number {
  return yardsPerPoint > 0 ? yards / yardsPerPoint : 0;
}

/**
 * Calculates fantasy points for a stat line under the league's scoring.
 * `position` is needed only for position-conditional rules (TE premium).
 */
export function calculateFantasyPoints(
  stats: ProjectionStats,
  league: League,
  position: string,
): number {
  const perReception =
    league.receptionPoints +
    (league.tePremium && position.toUpperCase() === "TE"
      ? league.tePremiumBonus
      : 0);

  return (
    yardagePoints(stats.passingYards, league.passingYards) +
    stats.passingTds * league.passingTds +
    stats.interceptions * league.interceptions +
    yardagePoints(stats.rushingYards, league.rushYards) +
    stats.rushingTds * league.rushingTds +
    stats.receptions * perReception +
    yardagePoints(stats.receivingYards, league.receivingYards) +
    stats.receivingTds * league.receivingTds +
    stats.fumblesLost * league.fumblesLost
  );
}
