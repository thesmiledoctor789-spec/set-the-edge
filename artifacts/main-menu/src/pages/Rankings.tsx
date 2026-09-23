import { LeagueAuthBoundary } from "@/components/leagues/LeagueAuthBoundary";
import { RankingsWorkspace } from "@/components/rankings/RankingsWorkspace";

/** Standalone player rankings, not league-team Power Rankings. */
export function Rankings() {
  return (
    <LeagueAuthBoundary
      title="Sign in to Rankings"
      description="Sign in to access your DraftIQu player rankings workspace."
    >
      <RankingsWorkspace />
    </LeagueAuthBoundary>
  );
}
