import { getLeagueOverview } from "./leagueOverview";
import {
  calculatePowerRankings,
  type PowerRankingsResult,
} from "./powerRankingsEngine";
import {
  getPersistedMarketValuesForPowerRankings,
  type MarketValueMetadata,
} from "./marketValues";

export type PowerRankingsWithMarketValues = PowerRankingsResult & {
  marketValues: MarketValueMetadata;
};

/**
 * Server-side Power Rankings service.  It intentionally accepts only the
 * authenticated identity and league id and obtains every calculation input
 * from the authorized overview projection.  In particular, browser callers
 * cannot submit user ids or market values.
 */
export async function getPowerRankings(
  userId: string,
  leagueId: string,
  options: { now?: Date } = {},
): Promise<PowerRankingsWithMarketValues> {
  const overview = await getLeagueOverview(userId, leagueId);
  const market = await getPersistedMarketValuesForPowerRankings(
    userId,
    leagueId,
    overview,
  );
  // Capture one instant for the complete calculation so every matchup sees
  // the same cutoff. Browser callers cannot submit this value; this option is
  // only for deterministic internal/read-only verification harnesses.
  const calculated = calculatePowerRankings(overview, market.values, {
    now: options.now ?? new Date(),
  });
  const marketStaleReason = market.metadata.staleReason;
  return {
    ...calculated,
    // The calculation remains pure and its existing roster/Sleeper freshness
    // contract is retained. A stale compatible source also makes derived
    // rankings stale without changing weights, optimizer, SOS, or version.
    freshness: {
      ...calculated.freshness,
      isStale: calculated.freshness.isStale || market.metadata.isStale,
      staleReason:
        calculated.freshness.staleReason ??
        marketStaleReason ??
        null,
    },
    marketValues: market.metadata,
  };
}

export const getLeaguePowerRankings = getPowerRankings;
