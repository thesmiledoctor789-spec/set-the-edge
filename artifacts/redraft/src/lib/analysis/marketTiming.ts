import type { Draft, DraftPick } from "@/lib/draft/models";
import { isPlaceholderPlayerId } from "@/lib/draft/engine";

export const MARKET_TIMING_MAX_SCORE = 30;
export const MARKET_TIMING_NEUTRAL_SCORE = 15;

/** A weighted swing of eight picks moves an individual pick from neutral to
 * either edge of the 0–30 Market Timing scale. Round damping prevents one
 * ordinary late-round ADP disagreement from dominating the whole draft. */
const FULL_SCALE_WEIGHTED_DELTA = 8;

export interface MarketTimingPickAudit {
  pick: DraftPick;
  /** Overall draft selection where the player was actually taken. */
  actualPick: number;
  /** Provider ADP captured when the pick was made; null means N/A. */
  marketAdp: number | null;
  /** actualPick - marketAdp. Positive is later than market (value). */
  adpDelta: number | null;
  /** Round-dampened delta used by the aggregate. */
  weightedDelta: number | null;
  /** Signed points this pick adds to/subtracts from the neutral 15/30. */
  contribution: number;
}

export interface MarketTimingAudit {
  entries: MarketTimingPickAudit[];
  coveredPickCount: number;
  missingPickCount: number;
  averageWeightedDelta: number;
  /** Exact score before display rounding. */
  rawScore: number;
  score: number;
  maxScore: typeof MARKET_TIMING_MAX_SCORE;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

function pickTimeMarketAdp(draft: Draft, pick: DraftPick): number | null {
  // Provider-pinned drafts must use the immutable pick-time capture. Legacy
  // drafts may fall back to the player's embedded ADP for compatibility.
  const marketAdp = draft.marketContext
    ? pick.marketAdp
    : (pick.marketAdp ?? pick.player.adp);
  if (!Number.isFinite(marketAdp)) return null;
  // Historical Yahoo pools use 999 only to keep unmatched players draftable.
  if (draft.marketContext?.adp.providerId === "yahoo" && marketAdp! >= 999) {
    return null;
  }
  return marketAdp!;
}

/**
 * Pure, advisor-independent Market Timing evidence.
 *
 * Every covered pick starts from the neutral midpoint and contributes its
 * bounded, round-dampened share to the final /30 score. Missing provider ADP
 * is explicit N/A with zero contribution and is excluded from the denominator.
 */
export function computeMarketTimingAudit(
  draft: Draft,
  teamId?: string,
): MarketTimingAudit {
  const team =
    (teamId ? draft.teams.find((candidate) => candidate.id === teamId) : null) ??
    draft.teams.find((candidate) => candidate.isUserTeam);
  if (!team) {
    return {
      entries: [],
      coveredPickCount: 0,
      missingPickCount: 0,
      averageWeightedDelta: 0,
      rawScore: MARKET_TIMING_NEUTRAL_SCORE,
      score: MARKET_TIMING_NEUTRAL_SCORE,
      maxScore: MARKET_TIMING_MAX_SCORE,
    };
  }

  const eligiblePicks = draft.draftHistory.filter(
    (pick) =>
      pick.teamId === team.id &&
      !pick.isKeeper &&
      !isPlaceholderPlayerId(pick.player.playerId),
  );
  const preliminary = eligiblePicks.map((pick) => {
    const marketAdp = pickTimeMarketAdp(draft, pick);
    const adpDelta =
      marketAdp === null ? null : pick.overallPick - marketAdp;
    const weightedDelta =
      adpDelta === null ? null : adpDelta / Math.sqrt(Math.max(1, pick.round));
    return { pick, marketAdp, adpDelta, weightedDelta };
  });
  const coveredPickCount = preliminary.filter(
    (entry) => entry.marketAdp !== null,
  ).length;
  const missingPickCount = preliminary.length - coveredPickCount;
  const contributionDivisor = Math.max(1, coveredPickCount);
  const maxSwing = MARKET_TIMING_MAX_SCORE - MARKET_TIMING_NEUTRAL_SCORE;

  const entries: MarketTimingPickAudit[] = preliminary.map((entry) => {
    const individualSwing =
      entry.weightedDelta === null
        ? 0
        : clamp(
            (entry.weightedDelta / FULL_SCALE_WEIGHTED_DELTA) * maxSwing,
            -maxSwing,
            maxSwing,
          );
    return {
      ...entry,
      actualPick: entry.pick.overallPick,
      contribution:
        entry.marketAdp === null ? 0 : individualSwing / contributionDivisor,
    };
  });
  const weightedDeltaTotal = entries.reduce(
    (sum, entry) => sum + (entry.weightedDelta ?? 0),
    0,
  );
  const averageWeightedDelta =
    coveredPickCount > 0 ? weightedDeltaTotal / coveredPickCount : 0;
  const rawScore = clamp(
    MARKET_TIMING_NEUTRAL_SCORE +
      entries.reduce((sum, entry) => sum + entry.contribution, 0),
    0,
    MARKET_TIMING_MAX_SCORE,
  );

  return {
    entries,
    coveredPickCount,
    missingPickCount,
    averageWeightedDelta,
    rawScore,
    score: Math.round(rawScore),
    maxScore: MARKET_TIMING_MAX_SCORE,
  };
}