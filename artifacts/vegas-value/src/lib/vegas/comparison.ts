// Vegas vs Platform ADP comparison (pure).
//
// For each player and each platform, compare the player's Vegas POSITIONAL
// rank against the platform's POSITIONAL ADP rank.
//
// Sign convention (per spec section 2):
//   difference = platformPositionRank - vegasPositionRank
//   POSITIVE  → Vegas ranks the player HIGHER (better) than the market → the
//               market is drafting him too late → "Vegas Value".
//   NEGATIVE  → Vegas ranks the player LOWER than the market → the market is
//               drafting him too early → "overpriced".
// Example: Bijan Vegas RB1, Sleeper RB2 → +1 (Vegas value).
//          Gibbs Vegas RB2, Sleeper RB1 → -1 (overpriced).
//          Cook  Vegas RB5, Sleeper RB3 → -2 (overpriced).
//
// IMPORTANT: platform ADP ranks are computed over the FULL platform ADP
// dataset ordering (NOT filtered to the Vegas-ranked universe). Filtering the
// platform pool to the Vegas keys compresses the platform's positional order
// until it artificially matches Vegas — that produced spurious 0 differences
// (e.g. Ja'Marr Chase / Trey McBride showing 0). See buildAdpRankMaps.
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
  /** platformPositionRank - vegasPositionRank (positive = Vegas higher/value). */
  difference: number | null;
  absDifference: number | null;
  /** difference as a fraction of positional pool size (−1..1). */
  percentileDifference: number | null;
  /** platformOverallRank - vegasOverallRank (positive = Vegas higher/value). */
  overallDifference: number | null;
  direction: ValueDirection;
  tier: DisagreementTier;
}

/**
 * Convert a platform's ADP entries into positional + overall rank maps.
 *
 * Ranks are computed over the FULL platform ADP dataset ordering — we do NOT
 * filter to the Vegas-ranked universe. Filtering compresses the platform's
 * positional order (e.g. if only some WRs have Vegas markets, the platform's
 * WR2 would be renumbered WR1) until the two rankings artificially agree,
 * which surfaced as bogus 0 differences. The platform's ADP order is its own
 * independent dataset and must be preserved exactly as the market drafts.
 */
export function buildAdpRankMaps(adp: AdpEntry[]): {
  positionRank: Map<string, number>;
  overallRank: Map<string, number>;
  adpByKey: Map<string, number>;
} {
  const relevant = [...adp].sort((a, b) => a.adp - b.adp);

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
          ? platformOverallRank - player.overallRank
          : null,
      direction: "neutral",
      tier: "minimal",
    };
  }

  // difference = platform rank − Vegas rank. Positive = Vegas ranks the player
  // HIGHER (better) than the market → value.
  const difference = platformPositionRank - player.positionRank;
  const absDifference = Math.abs(difference);
  const poolSize =
    options.positionPoolSize?.get(player.position.toUpperCase()) ?? 0;
  const percentileDifference = poolSize > 0 ? difference / poolSize : null;
  const direction: ValueDirection =
    difference > 0 ? "value" : difference < 0 ? "overpriced" : "neutral";

  return {
    platformPositionRank,
    platformOverallRank,
    platformAdp,
    difference,
    absDifference,
    percentileDifference,
    overallDifference:
      platformOverallRank !== null
        ? platformOverallRank - player.overallRank
        : null,
    direction,
    tier: classifyTier(absDifference, tiers),
  };
}
