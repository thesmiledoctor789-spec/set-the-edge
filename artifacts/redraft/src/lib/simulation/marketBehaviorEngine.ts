// MarketBehaviorEngine v1.0
//
// Answers exactly one question:
//   "How attractive is this player for this team at this point in the draft?"
//
// It does NOT run drafts, advance picks, select candidate pools, or roll the
// selection dice — that is the Simulation Engine's job. This engine scores a
// single candidate and returns the total plus every component score so any
// consumer (Simulation Engine, debug panel, Validation Lab) can see WHY.
//
// Scoring model: an additive weighted sum of independent, normalized
// (0.0–1.0) component scores. No multiplicative scoring; every weight lives
// in MarketBehaviorConfig and is tunable.
//
// v1.0 calibration note: the default adpWeight/balanceWeight are calibrated
// so that exp(totalScore) reproduces SimulationEngine v1's selection weights
// (geometric ADP-rank decay × positional balance factor) exactly. The other
// components are computed and reported for diagnostics with weight 0 by
// default — raising their weights is how future market-behavior versions
// change CPU tendencies without touching the Simulation Engine.
import type { League } from "@/lib/league";
import type { Draft, Team } from "@/lib/draft/models";
import { rosterSpotsPerTeam } from "@/lib/draft/models";

export const MARKET_BEHAVIOR_ENGINE_VERSION = "1.0.0";

// ── Candidate view ─────────────────────────────────────────────────────────────

/** The ONLY player fields the market behavior engine is allowed to read. */
export interface MarketCandidate {
  playerId: string;
  name: string;
  position: string;
  adp: number;
}

// ── Config ─────────────────────────────────────────────────────────────────────

export interface MarketBehaviorConfig {
  /** Weight of the ADP appropriateness score. */
  adpWeight: number;
  /** Weight of the positional need score. */
  needWeight: number;
  /** Weight of the starter-completion score. */
  starterWeight: number;
  /** Weight of the flex-flexibility score. */
  flexWeight: number;
  /** Weight of the positional balance score. */
  balanceWeight: number;
  /** Weight of the QB timing score (discourages early backup QB). */
  qbTimingWeight: number;
  /** Weight of the TE timing score (discourages early backup TE). */
  teTimingWeight: number;
  /** Weight of the small random variation component. */
  randomWeight: number;
  /**
   * ADP-rank span used to normalize the ADP score: rank 0 scores 1.0 and
   * rank >= adpRankSpan scores 0.0. Matches the Simulation Engine's
   * candidate pool size minus one.
   */
  adpRankSpan: number;
  /** Balance internals (moved from SimulationEngine v1's balanceFactor). */
  depthPickPenalty: number;
  flexOverStarterPenalty: number;
  /** Rounds from the end where backup QB/TE picks become acceptable. */
  backupTailRounds: number;
  /** Random source for the random variation component. */
  rng: () => number;
}

/**
 * Log-range used to map the multiplicative balance factor onto a 0–1 score:
 * balanceScore = 1 + ln(balanceFactor) / BALANCE_LOG_RANGE. With the default
 * balanceWeight equal to this constant, exp(balanceWeight × balanceScore) is
 * proportional to the original balance factor — preserving v1 behavior.
 *
 * The range covers every factor reachable under the hoarding cap (surplus is
 * bounded, worst ≈ depthPickPenalty × flexOverStarterPenalty^5 ≈ e^-7.4).
 * Factors below e^-BALANCE_LOG_RANGE clamp to score 0 — an explicit,
 * documented floor that can only engage in pathological emergency-relaxation
 * states, where any remaining pick is already a forced one.
 */
export const BALANCE_LOG_RANGE = 9;

export const defaultMarketBehaviorConfig: MarketBehaviorConfig = {
  // exp(adpWeight × adpScore) steps by exp(-adpWeight/adpRankSpan) ≈ 0.55
  // per ADP rank — SimulationEngine v1's weightDecay.
  adpWeight: Math.log(1 / 0.55) * 6,
  needWeight: 0,
  starterWeight: 0,
  flexWeight: 0,
  balanceWeight: BALANCE_LOG_RANGE,
  qbTimingWeight: 0,
  teTimingWeight: 0,
  randomWeight: 0,
  adpRankSpan: 6,
  depthPickPenalty: 0.12,
  flexOverStarterPenalty: 0.35,
  backupTailRounds: 5,
  rng: Math.random,
};

// ── Roster needs (shared with the Simulation Engine) ───────────────────────────

export interface RosterNeeds {
  /** Unfilled dedicated starting slots per position. */
  starterNeeds: Record<string, number>;
  /** Unfilled flex/superflex starting slots. */
  flexNeeds: number;
  superflexNeeds: number;
  /** Players rostered beyond the dedicated starting slots, per position. */
  positionSurplus: Record<string, number>;
  /** Positions at their useful roster cap (hard-excluded). */
  cappedPositions: Set<string>;
  /** Positions where a backup would be premature (soft-excluded until late). */
  backupPositions: Set<string>;
  /** Picks this team still gets to make (excluding pending keepers). */
  remainingPicks: number;
  totalStarterNeeds: number;
}

function countByPosition(team: Team): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const p of team.roster) {
    const pos = p.position.toUpperCase();
    counts[pos] = (counts[pos] ?? 0) + 1;
  }
  return counts;
}

export function assessRoster(
  draft: Draft,
  team: Team,
  backupTailRounds: number,
): RosterNeeds {
  const league: League = draft.leagueSettings;
  const counts = countByPosition(team);
  const starterSlots: Record<string, number> = {
    QB: league.qbSlots,
    RB: league.rbSlots,
    WR: league.wrSlots,
    TE: league.teSlots,
    // K/DST are dedicated-only starting slots — they never feed FLEX or
    // superflex. Zero slots ⇒ zero demand (standard leagues), so they never
    // appear as a roster need or a CPU pick unless the league configures them.
    K: league.kSlots,
    DST: league.defSlots,
  };

  // Fill dedicated slots first, overflow spills into flex, then superflex.
  // K/DST are dedicated-only: their overflow never touches flex/superflex.
  const starterNeeds: Record<string, number> = {};
  let flexUsed = 0;
  let superflexUsed = 0;
  for (const pos of ["RB", "WR", "TE", "QB", "K", "DST"]) {
    const have = counts[pos] ?? 0;
    const dedicated = starterSlots[pos];
    starterNeeds[pos] = Math.max(0, dedicated - have);
    let overflow = Math.max(0, have - dedicated);
    if (pos !== "QB" && pos !== "K" && pos !== "DST") {
      const toFlex = Math.min(overflow, league.flexSlots - flexUsed);
      flexUsed += toFlex;
      overflow -= toFlex;
    }
    if (league.superflex && pos !== "K" && pos !== "DST" && overflow > 0) {
      superflexUsed += Math.min(overflow, 1 - superflexUsed);
    }
  }
  const flexNeeds = Math.max(0, league.flexSlots - flexUsed);
  const superflexNeeds = league.superflex ? Math.max(0, 1 - superflexUsed) : 0;

  // Pending keepers still consume this team's future picks.
  const pendingKeeperCount = Object.values(draft.pendingKeepers).filter(
    (k) => k.teamId === team.id,
  ).length;
  const remainingPicks =
    rosterSpotsPerTeam(league) - team.roster.length - pendingKeeperCount;

  // Useful roster caps — real managers don't hoard onesie positions. These
  // are NOT arbitrary positional bans: they only cap HOARDING (a QB/TE stack
  // beyond a realistic backup), and each still permits the usual backup. K/DST
  // are deliberately NOT capped here — their scarcity is an emergent property
  // of the demand/value model, not a categorical rule: a K/DST carries a
  // zero-stat projection and a late ADP, so once its single dedicated slot is
  // filled it has ~zero marginal value and the market never reaches for a
  // second one. This mirrors how every other balance guard in the engine is
  // value-driven rather than an absolute ban (see the value guard in the
  // Simulation Engine's eligibility tiers).
  const caps: Record<string, number> = {
    QB: league.qbSlots + (league.superflex ? 2 : 1),
    TE: league.teSlots + 1 + (league.flexSlots > 0 ? 1 : 0),
    RB: Number.POSITIVE_INFINITY,
    WR: Number.POSITIVE_INFINITY,
  };
  const cappedPositions = new Set<string>();
  const backupPositions = new Set<string>();
  const totalRounds = rosterSpotsPerTeam(league);
  const lateDraft = draft.currentRound > totalRounds - backupTailRounds;
  for (const pos of ["QB", "TE"]) {
    const have = counts[pos] ?? 0;
    if (have >= caps[pos]) cappedPositions.add(pos);
    // Starters filled (incl. superflex appetite for QBs) → it's a backup.
    const starterAppetite =
      starterSlots[pos] + (pos === "QB" && league.superflex ? 1 : 0);
    if (have >= starterAppetite && !lateDraft) backupPositions.add(pos);
  }

  const totalStarterNeeds =
    starterNeeds.QB +
    starterNeeds.RB +
    starterNeeds.WR +
    starterNeeds.TE +
    starterNeeds.K +
    starterNeeds.DST +
    flexNeeds +
    superflexNeeds;

  const positionSurplus: Record<string, number> = {};
  for (const pos of ["QB", "RB", "WR", "TE", "K", "DST"]) {
    positionSurplus[pos] = Math.max(0, (counts[pos] ?? 0) - starterSlots[pos]);
  }

  return {
    starterNeeds,
    positionSurplus,
    flexNeeds,
    superflexNeeds,
    cappedPositions,
    backupPositions,
    remainingPicks,
    totalStarterNeeds,
  };
}

/** Positions eligible for a FLEX slot. K/DST never flex. */
const FLEX_POSITIONS = new Set(["RB", "WR", "TE"]);
/** Positions eligible for a superflex slot (QB-only extra). */
const SUPERFLEX_POSITIONS = new Set(["QB", "RB", "WR", "TE"]);

/** Does drafting this position fill an unfilled starting slot? */
export function fillsStarter(pos: string, needs: RosterNeeds): boolean {
  if ((needs.starterNeeds[pos] ?? 0) > 0) return true;
  if (FLEX_POSITIONS.has(pos) && needs.flexNeeds > 0) return true;
  if (SUPERFLEX_POSITIONS.has(pos) && needs.superflexNeeds > 0) return true;
  return false;
}

/** Does this position fill a dedicated slot (incl. superflex for QBs)? */
export function fillsDedicated(pos: string, needs: RosterNeeds): boolean {
  return (
    needs.starterNeeds[pos] > 0 || (pos === "QB" && needs.superflexNeeds > 0)
  );
}

// ── Evaluation ─────────────────────────────────────────────────────────────────

export interface ComponentScores {
  /** How appropriate this player is at the current draft position (0–1). */
  adpScore: number;
  /** How much this roster still needs this position (0–1). */
  needScore: number;
  /** Does this player fill an empty starting lineup slot? (0–1). */
  starterScore: number;
  /** Does this improve FLEX flexibility? (0–1). */
  flexScore: number;
  /** Does this keep roster construction realistic? (0–1). */
  balanceScore: number;
  /** 1.0 normally; 0.0 when this would be a premature backup QB. */
  qbTimingScore: number;
  /** 1.0 normally; 0.0 when this would be a premature backup TE. */
  teTimingScore: number;
  /** Small normalized random adjustment (0–1). */
  randomScore: number;
}

export interface CandidateEvaluation {
  totalScore: number;
  componentScores: ComponentScores;
}

/** Optional precomputed context so callers evaluating many candidates for
 *  the same pick don't recompute roster needs per candidate. */
export interface EvaluationContext {
  needs?: RosterNeeds;
  /** 0-based ADP rank of this candidate among available players. */
  rank?: number;
}

/**
 * The multiplicative positional balance factor from SimulationEngine v1,
 * preserved verbatim; the balance component maps it onto a 0–1 score.
 */
function balanceFactor(
  pos: string,
  needs: RosterNeeds,
  cfg: MarketBehaviorConfig,
): number {
  if (fillsDedicated(pos, needs)) return 1;
  const dedicatedNeedsRemain = Object.values(needs.starterNeeds).some(
    (n) => n > 0,
  );
  const surplus = needs.positionSurplus[pos] ?? 0;
  if (fillsStarter(pos, needs)) {
    // Only fills flex/superflex — penalize while dedicated slots elsewhere
    // are still open, escalating with every extra player already stacked.
    return dedicatedNeedsRemain
      ? Math.pow(cfg.flexOverStarterPenalty, surplus + 1)
      : 1;
  }
  // Pure depth pick — heavily penalize while any starter is unfilled.
  return needs.totalStarterNeeds > 0
    ? cfg.depthPickPenalty * Math.pow(cfg.flexOverStarterPenalty, surplus)
    : 1;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * Scores one candidate for the team currently under evaluation.
 * Pure aside from the injected rng used by the random variation component.
 */
export function evaluateCandidate(
  draft: Draft,
  team: Team,
  player: MarketCandidate,
  config: Partial<MarketBehaviorConfig> = {},
  context: EvaluationContext = {},
): CandidateEvaluation {
  const cfg: MarketBehaviorConfig = {
    ...defaultMarketBehaviorConfig,
    ...config,
  };
  const pos = player.position.toUpperCase();
  const needs =
    context.needs ?? assessRoster(draft, team, cfg.backupTailRounds);
  const rank =
    context.rank ??
    draft.availablePlayers.filter((p) => p.adp < player.adp).length;

  const league = draft.leagueSettings;
  const starterSlots: Record<string, number> = {
    QB: league.qbSlots,
    RB: league.rbSlots,
    WR: league.wrSlots,
    TE: league.teSlots,
    // K/DST are dedicated-only starters: their unfilled slots generate real
    // positional need so a team on the clock with an open K/DST slot scores
    // kickers/defenses correctly (needScore > 0) instead of always 0.
    K: league.kSlots,
    DST: league.defSlots,
  };

  // ADP Score — best-available scores 1.0, decaying linearly across the
  // candidate window so exp(weight × score) matches geometric rank decay.
  const span = Math.max(1, cfg.adpRankSpan);
  const adpScore = clamp01(1 - rank / span);

  // Position Need Score — fraction of this position's dedicated slots
  // still unfilled.
  const slots = starterSlots[pos] ?? 0;
  const needScore =
    slots > 0 ? clamp01((needs.starterNeeds[pos] ?? 0) / slots) : 0;

  // Starter Completion Score — dedicated slot 1.0, flex-only 0.5, depth 0.
  const starterScore = fillsDedicated(pos, needs)
    ? 1
    : fillsStarter(pos, needs)
      ? 0.5
      : 0;

  // Flex Score — does drafting this player keep/open FLEX flexibility? Only
  // FLEX-eligible positions (RB/WR/TE) count toward an open FLEX, and only
  // superflex-eligible positions (QB/RB/WR/TE) toward superflex. K/DST are
  // dedicated-only and NEVER flex, so a zero-projection kicker/defense can no
  // longer be promoted into an open FLEX slot.
  const flexScore =
    (FLEX_POSITIONS.has(pos) && needs.flexNeeds > 0) ||
    (SUPERFLEX_POSITIONS.has(pos) && needs.superflexNeeds > 0)
      ? 1
      : 0;

  // Positional Balance Score — log-mapped from the v1 balance factor.
  const bf = balanceFactor(pos, needs, cfg);
  const balanceScore = clamp01(1 + Math.log(bf) / BALANCE_LOG_RANGE);

  // QB/TE Timing Scores — 0 when this pick would be a premature backup.
  const qbTimingScore =
    pos === "QB" && needs.backupPositions.has("QB") ? 0 : 1;
  const teTimingScore =
    pos === "TE" && needs.backupPositions.has("TE") ? 0 : 1;

  // Random Variation — small normalized adjustment. The rng is only
  // consumed when the component actually participates in the total score:
  // the SimulationEngine owns randomness, and drawing here with a zero
  // weight would silently shift seeded draft reproductions.
  const randomScore = cfg.randomWeight > 0 ? cfg.rng() : 0.5;

  const componentScores: ComponentScores = {
    adpScore,
    needScore,
    starterScore,
    flexScore,
    balanceScore,
    qbTimingScore,
    teTimingScore,
    randomScore,
  };

  // Weighted sum — strictly additive; no multiplicative scoring.
  const totalScore =
    adpScore * cfg.adpWeight +
    needScore * cfg.needWeight +
    starterScore * cfg.starterWeight +
    flexScore * cfg.flexWeight +
    balanceScore * cfg.balanceWeight +
    qbTimingScore * cfg.qbTimingWeight +
    teTimingScore * cfg.teTimingWeight +
    randomScore * cfg.randomWeight;

  return { totalScore, componentScores };
}
