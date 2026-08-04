// SimulationEngine v1.1 — emulates how an average fantasy league drafts.
//
// This is NOT the recommendation engine. It never optimizes fantasy points;
// CPU picks are driven purely by MARKET VALUE (ADP) plus simple roster
// awareness, with controlled randomness so every simulation differs.
//
// Independence contract:
// - Knows nothing about projections, fantasy points, VORP, scarcity, tiers,
//   or rankings — it reads only playerId/position/adp from players.
// - The Draft Engine (and UI) simply ask simulateNextPick(draft) and receive
//   a selection; the engine stays a pure function of the draft state.
// - Future versions (platform-specific ADP, positional runs, team
//   tendencies, risk tolerance, ADP distributions, Monte Carlo) plug in via
//   SimulationConfig without any Draft Engine changes.
// v1.1: candidate SCORING is delegated to the MarketBehaviorEngine
// (marketBehaviorEngine.ts). This engine still owns simulation flow,
// candidate selection (eligibility tiers), randomness, and drafting.
import type { Draft } from "@/lib/draft/models";
import {
  assessRoster,
  defaultMarketBehaviorConfig,
  evaluateCandidate,
  fillsDedicated as mbFillsDedicated,
  fillsStarter,
  type ComponentScores,
  type MarketBehaviorConfig,
  type MarketCandidate,
} from "@/lib/simulation/marketBehaviorEngine";

export const SIMULATION_ENGINE_VERSION = "1.1.0";

// ── Market value view ──────────────────────────────────────────────────────────

/** The ONLY player fields the simulation engine reads (shared with the
 *  MarketBehaviorEngine). */
type MarketPlayer = MarketCandidate;

// ── Config ─────────────────────────────────────────────────────────────────────

export interface SimulationConfig {
  /** How many ADP-eligible players are considered per pick. */
  candidatePoolSize: number;
  /** Geometric decay applied down the candidate list (0-1; lower = chalkier). */
  weightDecay: number;
  /**
   * With this many rounds left, teams with unfilled starting slots draft
   * only starters (prevents impossible roster construction).
   */
  starterUrgencyBuffer: number;
  /** Rounds from the end where backup QB/TE picks become acceptable. */
  backupTailRounds: number;
  /**
   * Weight multiplier for a pure depth pick (fills no starting slot) while
   * the team still has unfilled starters. Keeps managers from stacking one
   * position while other starting spots sit empty.
   */
  depthPickPenalty: number;
  /**
   * Weight multiplier for a pick that only fills a flex/superflex slot while
   * dedicated starting slots at other positions remain unfilled (e.g. a 3rd
   * RB before any WR). Milder than depthPickPenalty — flexing early is
   * common, but real managers still diversify.
   */
  flexOverStarterPenalty: number;
  /**
   * Chance that a team even considers a flex-only pick (e.g. a 3rd RB)
   * while dedicated starting slots at other positions remain unfilled.
   * Most real managers diversify; a few stack early — this models that mix.
   */
  flexOnlyChance: number;
  /**
   * Max picks past best market value a team will reach to fill a dedicated
   * slot instead of a gated flex pick. If diversifying (e.g. jumping to a
   * TE/QB) costs more ADP than this, the flex gate is waived — real managers
   * take the best player, they don't reach 40 picks for a onesie.
   */
  maxDedicatedReach: number;
  /** Random source — inject for deterministic tests / future Monte Carlo. */
  rng: () => number;
  /**
   * Optional MarketBehaviorEngine overrides. By default the market config is
   * derived from this simulation config so the two engines stay calibrated.
   */
  market?: Partial<MarketBehaviorConfig>;
}

export const defaultSimulationConfig: SimulationConfig = {
  candidatePoolSize: 7,
  weightDecay: 0.55,
  starterUrgencyBuffer: 1,
  backupTailRounds: 5,
  depthPickPenalty: 0.12,
  flexOverStarterPenalty: 0.35,
  flexOnlyChance: 0.1,
  maxDedicatedReach: 6,
  rng: Math.random,
};

// ── Result ─────────────────────────────────────────────────────────────────────

/** Debug/tuning record for a single simulated pick. */
export interface SimulatedPickDebug {
  teamId: string;
  teamName: string;
  playerId: string;
  playerName: string;
  position: string;
  adp: number;
  overallPick: number;
  /** Positive = drafted ahead of ADP, negative = fell past ADP. */
  adpDiff: number;
  reason: string;
  /** MarketBehaviorEngine total score for the selected player. */
  totalScore: number;
  /** Every MarketBehaviorEngine component score for the selected player. */
  componentScores: ComponentScores;
}

export interface SimulatedPick {
  playerId: string;
  debug: SimulatedPickDebug;
}

// ── Roster awareness ───────────────────────────────────────────────────────────
// RosterNeeds/assessRoster/fillsStarter moved to the MarketBehaviorEngine in
// v1.1 (shared between eligibility here and scoring there).

// ── Core simulation ────────────────────────────────────────────────────────────

/**
 * Picks the player the team on the clock would realistically draft.
 * Market-driven (ADP + controlled randomness) with simple roster awareness.
 * Pure: does not mutate or advance the draft — callers apply the returned
 * playerId through the Draft Engine's draftPlayer().
 */
export function simulateNextPick(
  draft: Draft,
  config: Partial<SimulationConfig> = {},
): SimulatedPick {
  const cfg: SimulationConfig = { ...defaultSimulationConfig, ...config };
  // Guard against pathological config values.
  cfg.candidatePoolSize = Math.max(1, Math.floor(cfg.candidatePoolSize));
  cfg.weightDecay = Math.min(1, Math.max(0.01, cfg.weightDecay));
  if (draft.draftComplete || draft.currentTeamOnClock === null) {
    throw new Error("Cannot simulate a pick because the draft is complete.");
  }
  const team = draft.teams.find((t) => t.id === draft.currentTeamOnClock);
  if (!team) throw new Error("Team on the clock not found.");
  if (draft.availablePlayers.length === 0) {
    throw new Error("Cannot simulate a pick because no players are available.");
  }

  const pool: MarketPlayer[] = draft.availablePlayers.map((p) => ({
    playerId: p.playerId,
    name: p.name,
    position: p.position.toUpperCase(),
    adp: p.adp,
  }));
  // Draft-state pool is ADP-sorted, but don't rely on it.
  pool.sort((a, b) => a.adp - b.adp);

  const needs = assessRoster(draft, team, cfg.backupTailRounds);

  // Urgency: when remaining picks barely cover unfilled starters, draft
  // starters only — this is what prevents impossible roster construction.
  const mustFillStarters =
    needs.totalStarterNeeds > 0 &&
    needs.remainingPicks <= needs.totalStarterNeeds + cfg.starterUrgencyBuffer;

  // Does this position fill a dedicated slot (incl. superflex for QBs)?
  const fillsDedicated = (pos: string) => mbFillsDedicated(pos, needs);
  const dedicatedElsewhereRemain = Object.values(needs.starterNeeds).some(
    (n) => n > 0,
  ) || needs.superflexNeeds > 0;
  // Occasionally a manager stacks a flex early; usually they diversify.
  const allowFlexOnly =
    !dedicatedElsewhereRemain || cfg.rng() < cfg.flexOnlyChance;

  // Baseline eligibility: caps, backup suppression, and the late-draft
  // legality forcing (mustFillStarters) are never value-waived.
  // Hoarding cap — never value-waived; this is what makes extreme early
  // stacks impossible. While any starting slot is unfilled, a position may
  // not exceed its dedicated slots + flex capacity + 1 bench player (e.g.
  // max 4 RBs in a 2RB/1FLEX league until starters are covered). Zero-RB
  // style builds stay possible; pure position hoarding does not.
  // The superflex slot counts toward QB appetite only — in practice it is
  // a QB slot, so it must not raise the RB/WR/TE stacking ceiling.
  const flexCapacityFor = (pos: string): number =>
    draft.leagueSettings.flexSlots +
    (draft.leagueSettings.superflex && pos === "QB" ? 1 : 0);
  const hoardCapOk = (pos: string): boolean =>
    needs.totalStarterNeeds === 0 ||
    (needs.positionSurplus[pos] ?? 0) < flexCapacityFor(pos) + 1;
  // No manager opens a draft with 4 straight picks of one position: once a
  // roster is 3+ players deep in a single position and nothing else, that
  // position is blocked until the roster diversifies. Never waived.
  const monoPosition =
    team.roster.length >= 3 &&
    team.roster.every(
      (p) => p.position.toUpperCase() === team.roster[0].position.toUpperCase(),
    )
      ? team.roster[0].position.toUpperCase()
      : null;
  const isBaseEligible = (p: MarketPlayer): boolean => {
    if (needs.cappedPositions.has(p.position)) return false;
    if (needs.backupPositions.has(p.position)) return false;
    if (!hoardCapOk(p.position)) return false;
    if (monoPosition !== null && p.position === monoPosition) return false;
    if (mustFillStarters && !fillsStarter(p.position, needs)) return false;
    return true;
  };
  // No pure depth picks while starting slots sit empty — real managers
  // don't take a 4th RB/WR before rostering their other starters.
  const passesDepthRule = (p: MarketPlayer): boolean =>
    needs.totalStarterNeeds === 0 || fillsStarter(p.position, needs);
  // Flex-only picks (position's dedicated slots already full) are gated
  // while dedicated starters at other positions remain unfilled.
  const passesFlexGate = (p: MarketPlayer): boolean =>
    allowFlexOnly ||
    !dedicatedElsewhereRemain ||
    needs.totalStarterNeeds === 0 ||
    fillsDedicated(p.position);

  // Value guard: balance rules must not force a market reach. Pick the
  // strictest rule tier whose best option is within maxDedicatedReach picks
  // of ADP versus the best baseline-eligible player — if diversifying (e.g.
  // jumping 30 picks for the next TE) costs more than that, relax the rule
  // and let the weight penalties handle balance instead.
  const baseEligible = pool.filter(isBaseEligible);
  const eligibilityTiers: MarketPlayer[][] = [
    baseEligible.filter((p) => passesDepthRule(p) && passesFlexGate(p)),
    baseEligible.filter(passesDepthRule),
    baseEligible,
  ];
  const maxReach = Math.max(0, cfg.maxDedicatedReach);
  const bestBaseAdp = baseEligible[0]?.adp ?? Number.POSITIVE_INFINITY;
  const eligible =
    eligibilityTiers.find(
      (tier) => tier.length > 0 && tier[0].adp - bestBaseAdp <= maxReach,
    ) ?? baseEligible;
  // Graceful degradation: never dead-end, relaxing filters in order while
  // preserving the no-depth-before-starters invariant as long as ANY
  // starter-filling option exists. Full pool is a last-resort emergency.
  const relaxationTiers: MarketPlayer[][] = [
    eligible,
    // Drop the flex gate and backup suppression, keep caps + starter rule.
    pool.filter(
      (p) =>
        !needs.cappedPositions.has(p.position) &&
        (needs.totalStarterNeeds === 0 || fillsStarter(p.position, needs)),
    ),
    // Keep the starter rule even past caps (caps only guard hoarding).
    pool.filter(
      (p) => needs.totalStarterNeeds === 0 || fillsStarter(p.position, needs),
    ),
    // Emergency: anything not capped, then anything at all.
    pool.filter((p) => !needs.cappedPositions.has(p.position)),
    pool,
  ];
  const candidatesBase = relaxationTiers.find((tier) => tier.length > 0)!;
  const candidates = candidatesBase.slice(0, cfg.candidatePoolSize);

  // Scoring is delegated to the MarketBehaviorEngine. The market config is
  // derived from this simulation config so exp(totalScore) reproduces the
  // v1 selection weights (geometric ADP-rank decay × balance factor); any
  // field can be overridden via cfg.market for tuning.
  const marketCfg: Partial<MarketBehaviorConfig> = {
    ...defaultMarketBehaviorConfig,
    adpWeight:
      Math.log(1 / cfg.weightDecay) * Math.max(1, cfg.candidatePoolSize - 1),
    adpRankSpan: Math.max(1, cfg.candidatePoolSize - 1),
    depthPickPenalty: cfg.depthPickPenalty,
    flexOverStarterPenalty: cfg.flexOverStarterPenalty,
    backupTailRounds: cfg.backupTailRounds,
    rng: cfg.rng,
    ...cfg.market,
  };
  const evaluations = candidates.map((p, i) =>
    evaluateCandidate(draft, team, p, marketCfg, { needs, rank: i }),
  );

  // Weighted random selection. exp() turns the additive market score into a
  // multiplicative selection weight, geometrically favoring the best ADP so
  // top players usually leave near their ADP but never deterministically.
  const maxScore = Math.max(...evaluations.map((e) => e.totalScore));
  const weights = evaluations.map((e) => Math.exp(e.totalScore - maxScore));
  const total = weights.reduce((s, w) => s + w, 0);
  let roll = cfg.rng() * total;
  let chosenIndex = 0;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll <= 0) {
      chosenIndex = i;
      break;
    }
  }
  const chosen = candidates[chosenIndex];

  // Reason (for the developer debug panel).
  let reason: string;
  if (mustFillStarters && fillsStarter(chosen.position, needs)) {
    reason = needs.starterNeeds[chosen.position] > 0
      ? `Filled starting ${chosen.position} slot.`
      : `Filled starting FLEX slot.`;
  } else if (chosenIndex === 0 && chosen.playerId === pool[0].playerId) {
    reason = "Highest ADP remaining.";
  } else if (needs.starterNeeds[chosen.position] > 0) {
    reason = `${chosen.position} need with value near ADP.`;
  } else {
    reason = `${chosen.position} value near ADP.`;
  }

  return {
    playerId: chosen.playerId,
    debug: {
      teamId: team.id,
      teamName: team.name,
      playerId: chosen.playerId,
      playerName: chosen.name,
      position: chosen.position,
      adp: chosen.adp,
      overallPick: draft.currentOverallPick,
      adpDiff: Math.round(chosen.adp - draft.currentOverallPick),
      reason,
      totalScore: evaluations[chosenIndex].totalScore,
      componentScores: evaluations[chosenIndex].componentScores,
    },
  };
}
