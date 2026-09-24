import { LeagueAuthBoundary } from "@/components/leagues/LeagueAuthBoundary";
import { RankingsExperience } from "@/components/rankings/RankingsExperience";

/** Standalone player rankings, not league-team Power Rankings. */
export function Rankings() {
  return (
    <LeagueAuthBoundary
      title="Sign in to Rankings"
      description="Sign in to access DraftIQu Market Rankings and your player rankings workspace."
    >
      <RankingsExperience />
    </LeagueAuthBoundary>
  );
}
