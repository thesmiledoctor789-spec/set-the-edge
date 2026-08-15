// Vegas vs Platform ADP comparison (pure).
//
// For each player and each platform, compare the player's Vegas POSITIONAL
// rank against the platform's POSITIONAL ADP rank.
//
// Value Direction (per spec):
//   difference = vegasPositionRank - platformPositionAdpRank
//   POSITIVE  → Vegas ranks the player LOWER than ADP → "Vegas Lower /
//               overpriced" (market drafting him too early).
//   NEGATIVE  → Vegas ranks the player HIGHER than ADP → "Vegas Higher /
//               value" (market drafting him too late).
// Example: James Cook Vegas RB5, Sleeper RB3 → +2 (Vegas lower).
//          Jonathan Taylor Vegas RB4, Sleeper RB7 → -3 (Vegas higher).
//
// We never claim Vegas is objectively correct — this is market disagreement.
import type { RankedPlayer } from "@/lib/vegas/rankings";
import type { AdpEntry } from "@/lib/market/marketModels";

export type ValueDirection = "value" | "overpriced" | "neutral";
export type DisagreementTier =
  | "minimal"
  | "moderate"
  | "significant"
  | "major";

export interface TierThresholds {
  minimal: number; // 0..maxMinimal
  moderate: number; // up to maxModerate
  significant: number; // up to maxSignificant; beyond ⇒ major
}

/** Default disagreement tiers: 0-2 minimal, 3-5 moderate, 6-10 significant, >10 major. */
export const DEFAULT_TIERS: TierThresholds = {
  minimal: 2,
  moderate: 5,
  significant: 10,
};

export function classifyTier(
  absDiff: number,
  tiers: TierThresholds = DEFAULT_TIERS,
): DisagreementTier {
  if (absDiff <= tiers.minimal) return "minimal";
  if (absDiff <= tiers.moderate) return "moderate";
  if (absDiff <= tiers.significant) return "significant";
  return "major";
}

export interface PlatformComparison {
  /** Positional ADP rank on this platform (1-based), or null if no ADP. */
  platformPositionRank: number | null;
  /** Overall ADP rank on this platform (1-based), or null. */
  platformOverallRank: number | null;
  /** Raw platform ADP value, or null. */
  platformAdp: number | null;
  /** vegasPositionRank - platformPositionRank (positive = Vegas lower). */
  difference: number | null;
  absDifference: number | null;
  /** difference as a fraction of positional pool size (−1..1). */
  percentileDifference: number | null;
  /** vegasOverallRank - platformOverallRank. */
  overallDifference: number | null;
  direction: ValueDirection;
  tier: DisagreementTier;
}

/**
 * Convert a platform's ADP entries into positional + overall rank maps.
 * Only players in the ranked set are ranked (so ADP ranks align with the
 * Vegas positional universe).
 */
export function buildAdpRankMaps(
  adp: AdpEntry[],
  rankedKeys: ReadonlySet<string>,
): {
  positionRank: Map<string, number>;
  overallRank: Map<string, number>;
  adpByKey: Map<string, number>;
} {
  const relevant = adp
    .filter((e) => rankedKeys.has(e.playerKey))
    .sort((a, b) => a.adp - b.adp);

  const overallRank = new Map<string, number>();
  const adpByKey = new Map<string, number>();
  const posCounters = new Map<string, number>();
  const positionRank = new Map<string, number>();

  relevant.forEach((e, i) => {
    overallRank.set(e.playerKey, i + 1);
    adpByKey.set(e.playerKey, e.adp);
    const pos = e.position.toUpperCase();
    const next = (posCounters.get(pos) ?? 0) + 1;
    posCounters.set(pos, next);
    positionRank.set(e.playerKey, next);
  });

  return { positionRank, overallRank, adpByKey };
}

export interface CompareOptions {
  tiers?: TierThresholds;
  /** Size of each positional pool, for percentile difference. */
  positionPoolSize?: Map<string, number>;
}

/**
 * Compare one ranked (Vegas) player against a platform's ADP rank maps.
 */
export function comparePlayer(
  player: RankedPlayer,
  maps: ReturnType<typeof buildAdpRankMaps>,
  options: CompareOptions = {},
): PlatformComparison {
  const tiers = options.tiers ?? DEFAULT_TIERS;
  const platformPositionRank = maps.positionRank.get(player.playerKey) ?? null;
  const platformOverallRank = maps.overallRank.get(player.playerKey) ?? null;
  const platformAdp = maps.adpByKey.get(player.playerKey) ?? null;

  if (platformPositionRank === null) {
    return {
      platformPositionRank: null,
      platformOverallRank,
      platformAdp,
      difference: null,
      absDifference: null,
      percentileDifference: null,
      overallDifference:
        platformOverallRank !== null
          ? player.overallRank - platformOverallRank
          : null,
      direction: "neutral",
      tier: "minimal",
    };
  }

  const difference = player.positionRank - platformPositionRank;
  const absDifference = Math.abs(difference);
  const poolSize =
    options.positionPoolSize?.get(player.position.toUpperCase()) ?? 0;
  const percentileDifference = poolSize > 0 ? difference / poolSize : null;
  const direction: ValueDirection =
    difference < 0 ? "value" : difference > 0 ? "overpriced" : "neutral";

  return {
    platformPositionRank,
    platformOverallRank,
    platformAdp,
    difference,
    absDifference,
    percentileDifference,
    overallDifference:
      platformOverallRank !== null
        ? player.overallRank - platformOverallRank
        : null,
    direction,
    tier: classifyTier(absDifference, tiers),
  };
}
