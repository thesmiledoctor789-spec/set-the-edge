// Iron Throne Study — shared type definitions.
// 14-team full-PPR snake draft, 15 rounds: 1 QB, 2 RB, 3 WR, 1 TE, 1 FLEX, 1 K, 1 DST, 5 bench.
// JOE uses the exact CSV row order, followed by a deterministic Set the Edge
// fallback. Opponents use Set the Edge market ADP over the same complete pool.

// ── League config ────────────────────────────────────────────────────────────────

export const IRON_THRONE_TEAMS = 14;
export const IRON_THRONE_ROUNDS = 15;
export const IRON_THRONE_ROSTER: RosterConfig = {
  qb: 1,
  rb: 2,
  wr: 3,
  te: 1,
  flex: 1, // RB/WR/TE
  k: 1,
  dst: 1,
  bench: 5,
};
export const IRON_THRONE_TOTAL_PICKS = IRON_THRONE_TEAMS * IRON_THRONE_ROUNDS; // 210

// Fix #1: FAAB budget is $150 (Iron Throne-specific), not $200.
export const IRON_THRONE_FAAB_BUDGET = 150;

export interface RosterConfig {
  qb: number;
  rb: number;
  wr: number;
  te: number;
  flex: number;
  k: number;
  dst: number;
  bench: number;
}

// ── Player data ───────────────────────────────────────────────────────────────

export type IronThroneRankingSource = "csv" | "draftiqu_fallback";
export type IronThroneProjectionSource = "draftiqu" | "fallback_curve";

/** A player entry derived from the union of JOE's CSV and Set the Edge's pool. */
export interface IronThronePlayer {
  /**
   * Effective 1-based JOE order. CSV rows keep their exact My Overall Rank;
   * Set the Edge-only rows are appended after the CSV prefix.
   */
  csvRank: number;
  /** Whether JOE explicitly ranked this player or received the fallback order. */
  rankingSource: IronThroneRankingSource;
  /** Display name from the CSV when ranked there, otherwise Set the Edge. */
  name: string;
  /** Canonical roster position. */
  position: string; // QB/RB/WR/TE/K/DST
  /** Set the Edge market ADP, or CSV ADP only for unmatched CSV-only players. */
  adp: number;
  /** Set the Edge playerId if matched, else null. */
  playerId: string | null;
  /** Full-PPR fantasy point projection derived from Set the Edge pool or fallback curve. */
  projection: number;
  /** Explicit projection provenance. */
  projectionSource: IronThroneProjectionSource;
  /** True if projection came from fallback curve (no Set the Edge match). */
  isFallback: boolean;
}

// ── Archetypes ────────────────────────────────────────────────────────────────

export const OPPONENT_ARCHETYPES = [
  "ADP Fundamentalist",
  "RB Heavy",
  "WR Heavy",
  "Elite Player Chaser",
  "Zero RB",
  "Robust RB",
  "Elite TE",
  "QB Aggressor",
  "Value Drafter",
  "ADP With Randomness",
  "Upside Chaser",
  "Veteran Conservative",
  "High-Variance Chaos",
] as const;

export type OpponentArchetype = typeof OPPONENT_ARCHETYPES[number];

export interface ArchetypeWeights {
  /** Additive bonus to ADP score per position (lower = prefer earlier). */
  positionBias: Partial<Record<string, number>>;
  /** Multiplier on randomness window (1 = normal). */
  randomnessMult: number;
  /** ADP reach tolerance: max picks beyond market ADP the archetype will go. */
  reachTolerance: number;
  /** If true, drafts QB earlier than normal. */
  qbAggression: boolean;
  /** If true, forces a TE in rounds 1-3. */
  eliteTe: boolean;
  /** Picks best available by projection instead of ADP (with noise). */
  valueDraft: boolean;
}

// ── Draft simulation modifiers (Fix #9) ──────────────────────────────────────

/**
 * Optional per-draft modifiers injected by sensitivity scenarios.
 * Allow projection overrides and opponent behavior tweaks without
 * changing the player pool or archetypes globally.
 */
export interface SimulationModifiers {
  /**
   * Multiply each player's projection by this factor for season outcome scoring only.
   * Map from player name → multiplier. Does not affect pick decisions.
   */
  projectionMultipliers?: Map<string, number>;
  /**
   * Per-position ADP bias applied to ALL opponents (additive, in ADP units).
   * Positive = penalize position; negative = prefer position.
   */
  opponentPositionBias?: Partial<Record<string, number>>;
  /**
   * If set, players named in this set are unavailable at pick time for JOE
   * (simulates being "stolen" — drafted by opponents before JOE's turn).
   */
  forceStolenForJoe?: Set<string>;
  /**
   * If set, players named in this set are forced available for JOE regardless
   * of normal opponent selection (simulates "falling").
   */
  forceAvailableForJoe?: Set<string>;
}

// ── Roster accumulator ────────────────────────────────────────────────────────

/** Lightweight in-simulation roster (arrays of indices into the player pool). */
export interface SimRoster {
  qbs: number[];
  rbs: number[];
  wrs: number[];
  tes: number[];
  ks: number[];
  dsts: number[];
}

// ── Online accumulators (per slot) ───────────────────────────────────────────

/** Per-round pick accumulator for representativeRoster (Fix #7). */
export type RoundPickCounts = Map<string, number>; // name → count within round

export interface SlotAccumulator {
  slot: number; // 1-14
  trialsRun: number;
  // Championship/playoff/top3 counts
  champCount: number;
  playoffCount: number; // top-6
  top3Count: number;
  adpBaselineChampCount: number; // ADP-baseline for this slot
  // Projection totals for online mean
  totalProjectionSum: number;
  totalProjectionSumSq: number;
  starterProjectionSum: number;
  rosterStrengthSum: number; // Fix #5: lineup-conditioned strength
  rosterValueSum: number;
  adpValueSum: number;
  gradeSum: number;
  // Position counts — raw sums, divided by trialsRun on finalize (Fix #8)
  positionCounts: Record<string, number>;
  // Projection samples — all stored up to simulationsPerSlot for determinism (Fix #6)
  projectionSamples: number[];
  // Per-round pick frequencies (Fix #7): round (0-indexed) → name → count
  roundPickCounts: RoundPickCounts[];
  // Representative roster: most frequent player per round (Fix #7)
  representativeRoster: string[] | null;
  // ADP baseline champCount
  adpBaselineTotal: number;
}

// ── Bid test results ──────────────────────────────────────────────────────────

export const IRON_THRONE_BIDS = [0, 25, 50, 75, 90, 100, 110, 120, 125, 130, 135, 140, 145, 150] as const;
export type IronThroneBid = typeof IRON_THRONE_BIDS[number];

export type AuctionEnvironment = "conservative" | "balanced" | "aggressive" | "mixed";

export interface AuctionBidResult {
  /** The bid amount tested ($0–$150, IRON_THRONE_FAAB_BUDGET). */
  bid: number;
  environment: AuctionEnvironment;
  /** Distribution of resulting draft slots (1-14): raw counts summing to auctionsRun. */
  slotDistribution: number[];
  p1: number; // probability slot 1
  p2: number;
  p3: number;
  top5: number;
  expectedSlot: number;
  /** FAAB remaining after bid: IRON_THRONE_FAAB_BUDGET - bid (= 150 - bid). */
  faabRemaining: number;
  expectedChampionship: number; // derived from slot table
  auctionsRun: number;
}

export interface AuctionEnvironmentResult {
  environment: AuctionEnvironment;
  bidResults: AuctionBidResult[];
  /** False when callback cancellation stopped the bid grid before completion. */
  complete?: boolean;
  /** Optimal bid by draft equity (championship probability). */
  optimalBid: number;
  /** Descriptive one-step marginal-gain heuristic; not a full-season recommendation. */
  efficiencyKneeBid: number;
  /** Marginal stop: bid where adding $10 no longer improves championship. */
  marginalStopBid: number;
  /** Break-even draft equity gain per $10 retained FAAB. */
  breakEvenGainPer10: number;
}

// ── Sensitivity results ───────────────────────────────────────────────────────

export interface SensitivityScenario {
  name: string;
  description: string;
  /** Number of trials actually run (labeled, not inferred). */
  trialsRun: number;
  slot: number;
  joeChampionship: number;
  joePlayoff: number;
  avgProjection: number;
  /** Delta vs same-slot/same-seed paired base (not vs slot 1). Fix #9. */
  deltaVsBaseline: number;
  /** Baseline championship% for the paired base run. */
  baselineChampionship: number;
  /** Draft-only optimal bid after applying this tested slot's equity impact. */
  draftOnlyOptimalBid: number;
  /** Dollar change versus the baseline mixed-environment draft-only optimum. */
  optimalBidDelta: number;
  /** Scope disclosure for the bid impact calculation. */
  bidImpactMethod: string;
}

// ── Ranking discrepancy ───────────────────────────────────────────────────────

export interface RankingDiscrepancy {
  csvRank: number;
  name: string;
  position: string;
  /** JOE's authoritative My Overall Rank from the uploaded CSV. */
  joeOverallRank: number;
  adp: number;
  adpRank: number; // approximate rank of this ADP in the overall field
  /** joeOverallRank - adpRank; negative = JOE ranks the player higher. */
  delta: number;
  direction: "personal_premium" | "personal_discount" | "aligned";
}

// ── Slot result ───────────────────────────────────────────────────────────────

export interface SlotResult {
  slot: number;
  simulationsRun: number;
  // Model draft equity (NOT historical odds)
  modelChampionshipPct: number;
  modelPlayoffPct: number; // top-6
  modelTop3Pct: number;
  adpBaselineChampPct: number;
  rankingEdge: number; // modelChampionshipPct - adpBaselineChampPct
  // Projection stats
  avgProjection: number;
  medianProjection: number;
  p25Projection: number;
  p75Projection: number;
  avgStarterProjection: number;
  avgRosterStrength: number; // Fix #5: lineup-conditioned strength
  avgRosterValue: number;
  avgAdpValue: number;
  avgGrade: number;
  // Position counts: average per trial (Fix #8)
  positionCounts: Record<string, number>;
  // Early round picks (rounds 1-8): top picks by frequency, with round/position (Fix #7)
  topEarlyPicks: Array<{ name: string; position: string; round: number; frequency: number }>;
  // Representative roster: most frequent player per round across all 15 picks (Fix #7)
  representativeRoster: string[];
  // Gibbs pick frequency in rounds 1-8
  gibbsFrequency: number;
  // slotDelta: filled in second pass after all slots finalize (Fix #8)
  slotDelta: number;
}

// ── Recommendation object (Fix #12) ──────────────────────────────────────────

export interface IronThroneRecommendation {
  /** Best slot by model championship equity. */
  bestSlot: number;
  /** Slots within 0.5pp of best slot. */
  sweetSpotSlots: number[];
  /** Slot 1 model championship%. */
  slot1ChampPct: number;
  /** pp edge of personal order vs ADP baseline, averaged across all slots. */
  avgPersonalEdgePp: number;
  /** Optimal FAAB bid (draft-slot only, mixed env). */
  draftOnlyOptimalBid: number;
  /** Efficiency-knee FAAB bid (mixed env). */
  recommendedEfficiencyBid: number;
  /** Expected slot at efficiency-knee bid (mixed env). */
  expectedSlotAtKnee: number;
  /** p1 probability at efficiency-knee bid (mixed env). */
  p1AtKnee: number;
  /** Expected championship at efficiency-knee bid (mixed env). */
  expectedChampAtKnee: number;
  /** Best alternative slot (excluding best). */
  bestAlternativeSlot: number;
  /** Human-readable summary (derived from above, no hardcoded claims). */
  summary: string;
  /** Confidence label: "high" (≥10k trials), "medium" (≥2k), "low" (<2k). */
  confidence: "high" | "medium" | "low";
}

// ── Main result ───────────────────────────────────────────────────────────────

export interface DataQuality {
  /** Number of players explicitly ranked in JOE's uploaded CSV. */
  totalCsvPlayers: number;
  /** Complete de-duplicated availability pool used by every manager. */
  totalAvailablePlayers: number;
  /** Canonical Set the Edge pool size before unioning CSV-only rows. */
  totalDraftIQuPlayers: number;
  /** Set the Edge players appended after JOE's exact CSV prefix. */
  appendedDraftIQuPlayers: number;
  /** CSV-ranked rows successfully linked to canonical Set the Edge players. */
  matchedToDraftIQu: number;
  /** CSV-only rows whose projection required the position/ADP curve. */
  fallbackProjectionCount: number;
  fallbackNames: string[];
}

export interface IronThroneAssumptions {
  scoring: string;
  teams: number;
  rounds: number;
  rosterConfig: RosterConfig;
  joeOrderingSource: string;
  opponentOrderingSource: string;
  projectionSource: string;
  equityModel: string;
  trialsNote: string;
  auctionNote: string;
  tieBreakNote: string;
}

export interface IronThroneStudyResult {
  modelVersion: string;
  seed: number;
  simulationsPerSlot: number;
  dataQuality: DataQuality;
  slots: SlotResult[];
  auctionEnvironments: AuctionEnvironmentResult[];
  sensitivity: SensitivityScenario[];
  rankingDiscrepancies: RankingDiscrepancy[];
  assumptions: IronThroneAssumptions;
  /** Structured recommendation derived from simulation results (Fix #12). */
  recommendationObject: IronThroneRecommendation;
  /** Human-readable summary (backward-compatible). */
  recommendation: string;
}

// ── Study options ─────────────────────────────────────────────────────────────

export interface IronThroneStudyOptions {
  /** Custom CSV text (default: bundled DEFAULT_IRON_THRONE_CSV). */
  csvText?: string;
  /** Simulations per slot (default: 10000). */
  simulationsPerSlot?: number;
  /** Auction simulations per environment (default: 50000). */
  auctionsPerEnvironment?: number;
  /** Sensitivity trial count (default: 2000, must be actual simulation outcomes). */
  sensitivityTrials?: number;
  /** Global seed for deterministic PRNG streams. */
  seed?: number;
  /** Internal deterministic trial offset for sharded study generation. */
  trialOffset?: number;
  /** Cancellation callback: called each phase; return true to cancel. */
  cancel?: () => boolean;
  /** Progress callback: (phase, pct 0-1) */
  progress?: (phase: string, pct: number) => void;
}
