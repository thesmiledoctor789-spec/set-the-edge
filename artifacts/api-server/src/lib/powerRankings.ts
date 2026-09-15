import { getLeagueOverview } from "./leagueOverview";
import {
  calculatePowerRankings,
  type PowerRankingsResult,
} from "./powerRankingsEngine";

/**
 * Server-side Power Rankings service.  It intentionally accepts only the
 * authenticated identity and league id and obtains every calculation input
 * from the authorized overview projection.  In particular, browser callers
 * cannot submit user ids or market values.
 */
export async function getPowerRankings(
  userId: string,
  leagueId: string,
): Promise<PowerRankingsResult> {
  const overview = await getLeagueOverview(userId, leagueId);
  return calculatePowerRankings(overview);
}

export const getLeaguePowerRankings = getPowerRankings;
