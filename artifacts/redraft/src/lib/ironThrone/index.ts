// Iron Throne Study — Public API.
//
// Simple interface suitable for a Web Worker/UI:
//   runIronThroneStudy(options) → IronThroneStudyResult
//
// The result is fully serializable (no Maps, no class instances).
//
// Fixes applied in this version:
// #2: usePersonalOrder branch passed correctly
// #3: assignArchetypesForSlot() used per-slot (not single array for all slots)
// #5: joeRosterStrength used instead of joeTotalProjection for season ranking
// #8: slotDelta computed in a second pass after all slots finalize
// #9: sensitivity scenarios pass SimulationModifiers to simulateDraft;
//     deltaVsBaseline = scenario - same-slot paired base (not vs slot 1)
// #10: sortedOrders passed into simulateDraft to avoid per-trial re-sort
// #12: structured IronThroneRecommendation derived from actual results

export { DEFAULT_IRON_THRONE_CSV } from "./defaultCsv";
export { IRON_THRONE_BIDS, OPPONENT_ARCHETYPES, IRON_THRONE_FAAB_BUDGET } from "./types";
export {
  buildIronThronePlayers,
  parseIronThroneCsv,
} from "./playerPool";
export type {
  IronThronePlayer,
  IronThroneStudyOptions,
  IronThroneStudyResult,
  IronThroneRecommendation,
  SlotResult,
  AuctionBidResult,
  AuctionEnvironmentResult,
  SensitivityScenario,
  RankingDiscrepancy,
  DataQuality,
  IronThroneAssumptions,
  OpponentArchetype,
  RosterConfig,
  SimulationModifiers,
} from "./types";

import { DEFAULT_IRON_THRONE_CSV } from "./defaultCsv";
import {
  IRON_THRONE_TEAMS,
  IRON_THRONE_ROUNDS,
  IRON_THRONE_ROSTER,
  IRON_THRONE_FAAB_BUDGET,
  IRON_THRONE_BIDS,
} from "./types";
import type {
  IronThroneStudyOptions,
  IronThroneStudyResult,
  IronThroneRecommendation,
  SensitivityScenario,
  SlotAccumulator,
  SimulationModifiers,
} from "./types";
import { buildIronThronePlayers } from "./playerPool";
import { assignArchetypesForSlot } from "./archetypes";
import {
  simulateDraft,
  computeSeasonOutcome,
  computeStarterProjection,
  computeRosterStrength,
} from "./draftSim";
import {
  createSlotAccumulator,
  accumulateTrial,
  finalizeSlotResult,
  computeRankingDiscrepancies,
  buildSensitivityList,
} from "./analytics";
import type { TrialOutcome } from "./analytics";
import { buildPickPrng, buildTrialPrng } from "./prng";
import {
  runAuctionEnvironment,
  updateSlotChampTable,
} from "./auctionSim";
import type { AuctionEnvironment } from "./types";

const MODEL_VERSION = "1.2.0";

/**
 * Run the Iron Throne draft study.
 *
 * Phases:
 * 1. "slot/main" — simulationsPerSlot trials × 14 slots (personal + ADP baseline)
 * 2. "auction" — blind FAAB bid simulation for 4 environments
 * 3. "sensitivity" — sensitivity scenarios with sensitivityTrials each
 *
 * All probabilities are model draft-equity frequencies, NOT historical odds.
 */
export async function runIronThroneStudy(
  options: IronThroneStudyOptions = {},
  progress?: (phase: string, pct: number) => void,
): Promise<IronThroneStudyResult> {
  const {
    csvText = DEFAULT_IRON_THRONE_CSV,
    simulationsPerSlot = 10000,
    auctionsPerEnvironment = 50000,
    sensitivityTrials = 2000,
    seed = 42,
    trialOffset = 0,
    cancel,
  } = options;

  const onProgress = options.progress ?? progress;

  // ── Build player pool ────────────────────────────────────────────────────────
  const pool = buildIronThronePlayers(csvText);
  const players = pool.players;
  // Fix #10: pre-sorted index arrays, passed into simulateDraft each call
  const sortedOrders = pool.sortedOrders;

  // ── Slot simulation ──────────────────────────────────────────────────────────
  const slotAccumulators: SlotAccumulator[] = Array.from(
    { length: IRON_THRONE_TEAMS },
    (_, i) => createSlotAccumulator(i + 1),
  );
  const adpBaselineAccumulators: SlotAccumulator[] = Array.from(
    { length: IRON_THRONE_TEAMS },
    (_, i) => createSlotAccumulator(i + 1),
  );

  const totalTrials = simulationsPerSlot * IRON_THRONE_TEAMS;
  let trialsCompleted = 0;

  for (let slot = 1; slot <= IRON_THRONE_TEAMS; slot++) {
    if (cancel?.()) break;
    const acc = slotAccumulators[slot - 1];
    const adpAcc = adpBaselineAccumulators[slot - 1];

    // Fix #3: archetypes assigned per-slot so all 13 archetypes map to
    // the 13 opponents (not JOE's slot).
    const archetypesByTeam = assignArchetypesForSlot(slot);

    for (let trial = 0; trial < simulationsPerSlot; trial++) {
      if (cancel?.() && trial % 500 === 0) break;

      // Per-pick RNG factory: deterministic per (seed, trial+slot*1000003, overallPick).
      // Personal and ADP runs share the SAME opponent randomness for variance reduction.
      const pickRng = (overallPick: number) =>
        buildPickPrng(seed, trial + trialOffset + slot * 1000003, overallPick);

      // Fix #2 / Fix #10: personal-order run — JOE uses csvRank; sortedOrders passed in
      const personalResult = simulateDraft(
        players,
        slot,
        archetypesByTeam,
        true,         // usePersonalOrder: JOE uses csvRank
        pickRng,
        sortedOrders,
      );

      // Fix #2 / Fix #10: ADP-baseline run — JOE uses ADP order; same opponent rng
      const adpResult = simulateDraft(
        players,
        slot,
        archetypesByTeam,
        false,        // usePersonalOrder: JOE uses ADP
        pickRng,
        sortedOrders,
      );

      // Shared season RNG for paired uncertainty
      const seasonRng = buildTrialPrng(seed, trial + trialOffset + slot * 1000003, 0);

      // Fix #5: use rosterStrength (starter + depth * bench) for season ranking
      const personalOutcome = computeSeasonOutcome(
        personalResult.teamRosterStrengths,
        slot - 1,
        seasonRng,
      );

      const adpSeasonRng = buildTrialPrng(seed, trial + trialOffset + slot * 1000003, 1);
      const adpOutcome = computeSeasonOutcome(
        adpResult.teamRosterStrengths,
        slot - 1,
        adpSeasonRng,
      );

      // Fix #7: early round picks include round number
      const earlyRoundPicks = getEarlyRoundPicksWithRound(
        personalResult.joeRoster,
        8,
      );

      const personalStarterBd = computeStarterProjection(personalResult.joeRoster, players);

      const trialOutcome: TrialOutcome = {
        totalProjection: personalResult.joeTotalProjection,
        starterProjection: personalStarterBd.starter,
        rosterStrength: personalResult.joeRosterStrength,
        joeChamp: personalOutcome.joeChamp,
        joePlayoff: personalOutcome.joePlayoff,
        joeTop3: personalOutcome.joeTop3,
        adpBaselineChamp: false,
        roster: personalResult.joeRoster,
        earlyRoundPicks,
      };

      accumulateTrial(acc, trialOutcome, players);

      // ADP baseline accumulation
      const adpEarlyPicks = getEarlyRoundPicksWithRound(adpResult.joeRoster, 8);
      const adpStarterBd = computeStarterProjection(adpResult.joeRoster, players);
      const adpRosterStrength = computeRosterStrength(adpResult.joeRoster, players);

      const adpTrialOutcome: TrialOutcome = {
        totalProjection: adpResult.joeTotalProjection,
        starterProjection: adpStarterBd.starter,
        rosterStrength: adpRosterStrength,
        joeChamp: adpOutcome.joeChamp,
        joePlayoff: adpOutcome.joePlayoff,
        joeTop3: adpOutcome.joeTop3,
        adpBaselineChamp: adpOutcome.joeChamp,
        roster: adpResult.joeRoster,
        earlyRoundPicks: adpEarlyPicks,
      };
      accumulateTrial(adpAcc, adpTrialOutcome, players);

      trialsCompleted++;
      if (trialsCompleted % 1000 === 0) {
        onProgress?.("slot/main", trialsCompleted / totalTrials);
      }
    }
  }

  onProgress?.("slot/main", 1.0);

  // ── Finalize slot results (first pass) ──────────────────────────────────────
  // Fix #8: slotDelta is set to 0 by finalizeSlotResult; second pass fills it in
  const slotsFirstPass = slotAccumulators.flatMap((acc, i) => {
    if (acc.trialsRun === 0) return [];
    const result = finalizeSlotResult(acc, players);
    const adpAcc = adpBaselineAccumulators[i];
    const adpChampPct = adpAcc.trialsRun > 0 ? adpAcc.champCount / adpAcc.trialsRun : 0;
    return [{
      ...result,
      adpBaselineChampPct: adpChampPct,
      rankingEdge: result.modelChampionshipPct - adpChampPct,
    }];
  });

  // Fix #8: second pass — compute slotDelta against slot 1 (now that all slots are final)
  const slot1Champ = slotsFirstPass.find((s) => s.slot === 1)?.modelChampionshipPct ?? 0;
  const slots = slotsFirstPass.map((s) => ({
    ...s,
    slotDelta: s.modelChampionshipPct - slot1Champ,
  }));

  // Update slot champ table for auction module
  updateSlotChampTable(slots.map((s) => s.modelChampionshipPct));

  // ── Auction simulation ───────────────────────────────────────────────────────
  if (cancel?.()) {
    return buildPartialResult(
      seed, simulationsPerSlot, pool.dataQuality, slots, [], [], [],
      MODEL_VERSION,
    );
  }

  const environments: AuctionEnvironment[] = ["conservative", "balanced", "aggressive", "mixed"];
  const auctionEnvs = [];

  for (let ei = 0; ei < environments.length; ei++) {
    if (cancel?.()) break;
    const env = environments[ei];
    const result = runAuctionEnvironment(
      env,
      auctionsPerEnvironment,
      seed + ei * 137,
      cancel,
      (_, pct) => onProgress?.("auction", (ei + pct) / environments.length),
    );
    if (
      result.complete === false ||
      result.bidResults.length !== IRON_THRONE_BIDS.length ||
      cancel?.()
    ) {
      break;
    }
    auctionEnvs.push(result);
  }

  onProgress?.("auction", 1.0);

  // ── Sensitivity scenarios ────────────────────────────────────────────────────
  if (cancel?.()) {
    return buildPartialResult(
      seed, simulationsPerSlot, pool.dataQuality, slots, auctionEnvs, [], [],
      MODEL_VERSION,
    );
  }

  const sensitivityResults = await runSensitivityScenarios(
    players,
    sortedOrders,
    seed,
    sensitivityTrials,
    cancel,
    onProgress,
  );

  if (cancel?.()) {
    const completedSensitivity = annotateSensitivityBidImpact(
      buildSensitivityList(sensitivityResults),
      slots,
      auctionEnvs,
    );
    return buildPartialResult(
      seed,
      simulationsPerSlot,
      pool.dataQuality,
      slots,
      auctionEnvs,
      completedSensitivity,
      [],
      MODEL_VERSION,
    );
  }

  onProgress?.("sensitivity", 1.0);

  // ── Ranking discrepancies ────────────────────────────────────────────────────
  const rankingDiscrepancies = computeRankingDiscrepancies(players);

  // ── Sensitivity list ─────────────────────────────────────────────────────────
  // Fix #9: buildSensitivityList receives baselineChamp per scenario
  const sensitivity = annotateSensitivityBidImpact(
    buildSensitivityList(sensitivityResults),
    slots,
    auctionEnvs,
  );

  // ── Structured recommendation (Fix #12) ──────────────────────────────────────
  const recommendationObject = buildRecommendationObject(slots, auctionEnvs, simulationsPerSlot);

  return {
    modelVersion: MODEL_VERSION,
    seed,
    simulationsPerSlot,
    dataQuality: pool.dataQuality,
    slots,
    auctionEnvironments: auctionEnvs,
    sensitivity,
    rankingDiscrepancies,
    assumptions: {
      scoring: "Full PPR (1.0 PPR)",
      teams: IRON_THRONE_TEAMS,
      rounds: IRON_THRONE_ROUNDS,
      rosterConfig: IRON_THRONE_ROSTER,
      joeOrderingSource:
        "Exact CSV My Overall Rank prefix, then Set the Edge-only players by ADP → higher full-PPR projection → stable player ID",
      opponentOrderingSource:
        "Complete Set the Edge pool ordered by market ADP with 13 probabilistic archetypes",
      projectionSource:
        "Canonical Set the Edge full-PPR projections; fallback curve only for unmatched CSV-only names",
      equityModel: "MODEL DRAFT EQUITY — simulated frequencies, not historical true odds",
      trialsNote: `${simulationsPerSlot.toLocaleString()} trials per slot × 14 slots = ${(simulationsPerSlot * 14).toLocaleString()} total drafts`,
      auctionNote: `FAAB budget $${IRON_THRONE_FAAB_BUDGET}; tie-breaking is seeded-random per auction`,
      tieBreakNote: "Auction tie-breaking is random (seeded), not JOE-first; $150 bid may not guarantee slot 1",
    },
    recommendationObject,
    recommendation: recommendationObject.summary,
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Fix #7: returns picks with round index (1-based rounds). */
function getEarlyRoundPicksWithRound(
  joeRoster: number[],
  maxRounds: number,
): Array<{ idx: number; round: number }> {
  const picks: Array<{ idx: number; round: number }> = [];
  for (let i = 0; i < Math.min(maxRounds, joeRoster.length); i++) {
    picks.push({ idx: joeRoster[i], round: i + 1 });
  }
  return picks;
}

// ── Sensitivity scenario definitions ─────────────────────────────────────────

interface SensitivityScenarioDef {
  name: string;
  description: string;
  slot: number;
  modifiers: SimulationModifiers;
}

/** Fix #9: define scenarios with actual SimulationModifiers. */
function buildSensitivityScenarioDefs(players: ReturnType<typeof buildIronThronePlayers>["players"]): SensitivityScenarioDef[] {
  // Build player name sets for discrepancy scenarios
  // Players JOE ranks significantly below ADP = "discount" players
  // Players JOE ranks significantly above ADP = "premium" players
  const adpSorted = [...players].sort((a, b) => a.adp - b.adp);
  const adpRankMap = new Map<string, number>();
  const identity = (player: (typeof players)[number]) =>
    player.playerId ?? `${player.position}:${player.name.trim().toLowerCase()}`;
  adpSorted.forEach((p, i) => adpRankMap.set(identity(p), i + 1));

  const discountPlayers = new Set<string>(); // JOE ranks lower than ADP
  const premiumPlayers = new Set<string>();  // JOE ranks higher than ADP
  for (const p of players) {
    if (p.rankingSource !== "csv") continue;
    const adpRank = adpRankMap.get(identity(p)) ?? p.csvRank;
    const delta = p.csvRank - adpRank; // negative = JOE ranks higher
    if (delta > 15) discountPlayers.add(p.name); // JOE 15+ spots lower
    if (delta < -15) premiumPlayers.add(p.name); // JOE 15+ spots higher
  }

  const topThree = players
    .filter((player) => player.csvRank <= 3)
    .sort((a, b) => a.csvRank - b.csvRank);
  const topThreeAverageProjection =
    topThree.reduce((sum, player) => sum + player.projection, 0) /
    Math.max(1, topThree.length);
  const compressedTopThree = new Map(
    topThree.map((player) => [
      player.name,
      topThreeAverageProjection / Math.max(1, player.projection),
    ]),
  );
  const gibbsAdvantage = new Map<string, number>([
    ["Jahmyr Gibbs", 1.12],
  ]);

  return [
    {
      name: "Baseline",
      description: "Identical to main simulation — used as baseline for sensitivity delta",
      slot: 5,
      modifiers: {},
    },
    {
      name: "Top-Three Compressed",
      description: "The first three players on JOE's board are scored at equal projected value",
      slot: 1,
      modifiers: { projectionMultipliers: compressedTopThree },
    },
    {
      name: "Gibbs Advantage",
      description: "Jahmyr Gibbs receives a 12% season-value lift to test the ceiling case for 1.01",
      slot: 1,
      modifiers: { projectionMultipliers: gibbsAdvantage },
    },
    {
      name: "WR-Aggressive Market",
      description: "All opponents receive a -10 WR ADP bias; measures JOE's personal WR value",
      slot: 5,
      modifiers: { opponentPositionBias: { WR: -10 } },
    },
    {
      name: "RB-Aggressive Market",
      description: "All opponents receive a -10 RB ADP bias; measures JOE's personal RB value",
      slot: 5,
      modifiers: { opponentPositionBias: { RB: -10 } },
    },
    {
      name: "TE Squeeze",
      description: "All opponents receive a -15 TE ADP bias; top TEs taken early",
      slot: 5,
      modifiers: { opponentPositionBias: { TE: -15 } },
    },
    {
      name: "Personal Discounts Fall",
      description: "JOE's discount players (ranked below ADP) are forced available to him",
      slot: 8,
      modifiers: { forceAvailableForJoe: discountPlayers },
    },
    {
      name: "Personal Discounts Stolen",
      description: "JOE's discount players (ranked below ADP) are pre-taken before JOE picks",
      slot: 8,
      modifiers: { forceStolenForJoe: discountPlayers },
    },
    {
      name: "Premium Players Fall",
      description: "JOE's premium players (ranked above ADP) are forced available to him",
      slot: 3,
      modifiers: { forceAvailableForJoe: premiumPlayers },
    },
    {
      name: "QB Compression",
      description: "All opponents prioritize QB earlier (-20 QB bias); QB scarcity scenario",
      slot: 7,
      modifiers: { opponentPositionBias: { QB: -20 } },
    },
  ];
}

/** Fix #9: run sensitivity scenarios with actual SimulationModifiers. */
async function runSensitivityScenarios(
  players: ReturnType<typeof buildIronThronePlayers>["players"],
  sortedOrders: ReturnType<typeof buildIronThronePlayers>["sortedOrders"],
  seed: number,
  trialsPerScenario: number,
  cancel?: () => boolean,
  onProgress?: (phase: string, pct: number) => void,
): Promise<Array<{
  name: string;
  description: string;
  trialsRun: number;
  slot: number;
  joeChamp: number;
  joePlayoff: number;
  avgProjection: number;
  baselineChamp: number; // Fix #9: paired same-slot base
}>> {
  const scenarioDefs = buildSensitivityScenarioDefs(players);
  const results = [];
  let interrupted = false;

  for (let si = 0; si < scenarioDefs.length; si++) {
    if (cancel?.()) {
      interrupted = true;
      break;
    }
    const scenarioDef = scenarioDefs[si];
    const slot = scenarioDef.slot;

    // Fix #3: archetype assignment is per-slot
    const archetypesByTeam = assignArchetypesForSlot(slot);

    let champCount = 0;
    let playoffCount = 0;
    let projSum = 0;
    // Fix #9: parallel baseline run with identical RNG stream, no modifiers
    let baselineChampCount = 0;

    let completedTrials = 0;
    for (let trial = 0; trial < trialsPerScenario; trial++) {
      if (trial % 200 === 0 && cancel?.()) {
        interrupted = true;
        break;
      }

      const pickRng = (overallPick: number) =>
        buildPickPrng(seed + si * 99991, trial + 500000, overallPick);

      // Scenario run with modifiers
      const result = simulateDraft(
        players,
        slot,
        archetypesByTeam,
        true,
        pickRng,
        sortedOrders,
        scenarioDef.modifiers,
      );

      const seasonRng = buildTrialPrng(seed + si * 99991, trial + 500000, 0);
      const outcome = computeSeasonOutcome(
        result.teamRosterStrengths,
        slot - 1,
        seasonRng,
      );

      if (outcome.joeChamp) champCount++;
      if (outcome.joePlayoff) playoffCount++;
      projSum += result.joeTotalProjection;

      // Fix #9: baseline run — same RNG, no modifiers
      const basePickRng = (overallPick: number) =>
        buildPickPrng(seed + si * 99991, trial + 500000, overallPick);
      const baseResult = simulateDraft(
        players,
        slot,
        archetypesByTeam,
        true,
        basePickRng,
        sortedOrders,
        undefined, // no modifiers
      );
      const baseSeasonRng = buildTrialPrng(seed + si * 99991, trial + 500000, 0);
      const baseOutcome = computeSeasonOutcome(
        baseResult.teamRosterStrengths,
        slot - 1,
        baseSeasonRng,
      );
      if (baseOutcome.joeChamp) baselineChampCount++;
      completedTrials++;
    }

    if (interrupted || completedTrials !== trialsPerScenario) break;

    results.push({
      name: scenarioDef.name,
      description: scenarioDef.description,
      trialsRun: trialsPerScenario,
      slot,
      joeChamp: champCount / trialsPerScenario,
      joePlayoff: playoffCount / trialsPerScenario,
      avgProjection: projSum / trialsPerScenario,
      baselineChamp: baselineChampCount / trialsPerScenario, // Fix #9
    });

    onProgress?.("sensitivity", (si + 1) / scenarioDefs.length);
  }

  return results;
}

// ── Structured recommendation (Fix #12) ──────────────────────────────────────

export function buildRecommendationObject(
  slots: ReturnType<typeof finalizeSlotResult>[],
  auctionEnvs: ReturnType<typeof runAuctionEnvironment>[],
  simulationsPerSlot: number,
): IronThroneRecommendation {
  // Best slot by model championship equity
  const bestSlotResult = slots.reduce((best, s) =>
    s.modelChampionshipPct > best.modelChampionshipPct ? s : best,
  );
  const bestSlot = bestSlotResult.slot;
  const bestChamp = bestSlotResult.modelChampionshipPct;

  // Sweet-spot slots: within 0.5pp of best
  const sweetSpotSlots = slots
    .filter((s) => bestChamp - s.modelChampionshipPct <= 0.005)
    .map((s) => s.slot)
    .sort((a, b) => a - b);

  // Slot 1 champ
  const slot1Champ = slots.find((s) => s.slot === 1)?.modelChampionshipPct ?? 0;

  // Average personal edge across all slots
  const avgPersonalEdgePp =
    (slots.reduce((sum, s) => sum + s.rankingEdge, 0) / slots.length) * 100;

  // Auction stats from mixed environment
  const mixedAuction = auctionEnvs.find((e) => e.environment === "mixed");
  const draftOnlyOptimalBid = mixedAuction?.optimalBid ?? 0;
  const recommendedEfficiencyBid = mixedAuction?.efficiencyKneeBid ?? 0;

  // Find the bid result for the efficiency knee bid
  const kneeResult = mixedAuction?.bidResults.find(
    (r) => r.bid === recommendedEfficiencyBid,
  );
  const expectedSlotAtKnee = kneeResult?.expectedSlot ?? 7;
  const p1AtKnee = kneeResult?.p1 ?? 0;
  const expectedChampAtKnee = kneeResult?.expectedChampionship ?? 0;

  // Best alternative slot (second best, excluding bestSlot)
  const sortedByChamp = [...slots]
    .filter((s) => s.slot !== bestSlot)
    .sort((a, b) => b.modelChampionshipPct - a.modelChampionshipPct);
  const bestAlternativeSlot = sortedByChamp[0]?.slot ?? (bestSlot === 1 ? 2 : 1);

  // Confidence based on simulation count
  const confidence: IronThroneRecommendation["confidence"] =
    simulationsPerSlot >= 10000 ? "high"
    : simulationsPerSlot >= 2000 ? "medium"
    : "low";

  // Derived summary — no hardcoded claims
  const summary = [
    `Iron Throne Study v${MODEL_VERSION} — Model Draft Equity (${simulationsPerSlot.toLocaleString()} trials/slot, ${confidence} confidence):`,
    ``,
    `Best slot by model equity: Slot ${bestSlot} (${(bestChamp * 100).toFixed(1)}% championship).`,
    sweetSpotSlots.length > 1
      ? `Sweet-spot slots (within 0.5pp): ${sweetSpotSlots.join(", ")}.`
      : "",
    `Slot 1 (Gibbs): ${(slot1Champ * 100).toFixed(1)}% championship.`,
    ``,
    `JOE's personal order vs. ADP baseline: avg ${avgPersonalEdgePp.toFixed(2)}pp ranking edge.`,
    `Best alternative slot: ${bestAlternativeSlot} (${((sortedByChamp[0]?.modelChampionshipPct ?? 0) * 100).toFixed(1)}% championship).`,
    ``,
    `Blind FAAB — draft-only analysis (mixed env, $${IRON_THRONE_FAAB_BUDGET} budget):`,
    `  Draft-only optimum: $${draftOnlyOptimalBid}; one-step marginal-gain heuristic: $${recommendedEfficiencyBid}.`,
    `  At the heuristic bid: expected slot ${expectedSlotAtKnee.toFixed(1)}, p(slot 1) ${(p1AtKnee * 100).toFixed(1)}%, expected model equity ${(expectedChampAtKnee * 100).toFixed(1)}%.`,
    `  Retained-FAAB waiver value is not modeled, so no full-season optimal bid is claimed.`,
    `  Tie-breaking is random-seeded; $${IRON_THRONE_FAAB_BUDGET} does not guarantee slot 1.`,
    ``,
    `All probabilities are MODEL EQUITY (simulated frequencies), not historical true odds.`,
  ].filter((line) => line !== "").join("\n");

  return {
    bestSlot,
    sweetSpotSlots,
    slot1ChampPct: slot1Champ,
    avgPersonalEdgePp,
    draftOnlyOptimalBid,
    recommendedEfficiencyBid,
    expectedSlotAtKnee,
    p1AtKnee,
    expectedChampAtKnee,
    bestAlternativeSlot,
    summary,
    confidence,
  };
}

export function annotateSensitivityBidImpact(
  scenarios: ReturnType<typeof buildSensitivityList>,
  slots: ReturnType<typeof finalizeSlotResult>[],
  auctionEnvs: ReturnType<typeof runAuctionEnvironment>[],
): SensitivityScenario[] {
  const mixedAuction = auctionEnvs.find(
    (environment) => environment.environment === "mixed",
  );
  const baselineOptimalBid = mixedAuction?.optimalBid ?? 0;

  return scenarios.map((scenario) => {
    let draftOnlyOptimalBid = baselineOptimalBid;
    let bestExpectedEquity = -Infinity;

    for (const bid of mixedAuction?.bidResults ?? []) {
      const expectedEquity = bid.slotDistribution.reduce(
        (sum, count, index) => {
          const slot = slots[index];
          if (!slot || bid.auctionsRun === 0) return sum;
          const slotEquity =
            slot.slot === scenario.slot
              ? scenario.joeChampionship
              : slot.modelChampionshipPct;
          return sum + (count / bid.auctionsRun) * slotEquity;
        },
        0,
      );
      if (expectedEquity > bestExpectedEquity) {
        bestExpectedEquity = expectedEquity;
        draftOnlyOptimalBid = bid.bid;
      }
    }

    return {
      ...scenario,
      draftOnlyOptimalBid,
      optimalBidDelta: draftOnlyOptimalBid - baselineOptimalBid,
      bidImpactMethod:
        "Mixed-room draft-only reweighting; only the tested slot's equity is changed.",
    };
  });
}

// ── Partial result builder ────────────────────────────────────────────────────

function buildPartialResult(
  seed: number,
  simulationsPerSlot: number,
  dataQuality: ReturnType<typeof buildIronThronePlayers>["dataQuality"],
  slots: ReturnType<typeof finalizeSlotResult>[],
  auctionEnvs: ReturnType<typeof runAuctionEnvironment>[],
  sensitivity: ReturnType<typeof buildSensitivityList>,
  rankingDiscrepancies: ReturnType<typeof computeRankingDiscrepancies>,
  modelVersion: string,
): IronThroneStudyResult {
  const actualSimulationsPerSlot =
    slots.length > 0
      ? Math.min(...slots.map((slot) => slot.simulationsRun))
      : 0;
  const partialRec: IronThroneRecommendation = {
    bestSlot: 1,
    sweetSpotSlots: [1],
    slot1ChampPct: 0,
    avgPersonalEdgePp: 0,
    draftOnlyOptimalBid: 0,
    recommendedEfficiencyBid: 0,
    expectedSlotAtKnee: 7,
    p1AtKnee: 0,
    expectedChampAtKnee: 0,
    bestAlternativeSlot: 2,
    summary: "Study cancelled before completion.",
    confidence: "low",
  };

  return {
    modelVersion,
    seed,
    simulationsPerSlot: actualSimulationsPerSlot,
    dataQuality,
    slots,
    auctionEnvironments: auctionEnvs,
    sensitivity,
    rankingDiscrepancies,
    assumptions: {
      scoring: "Full PPR",
      teams: IRON_THRONE_TEAMS,
      rounds: IRON_THRONE_ROUNDS,
      rosterConfig: IRON_THRONE_ROSTER,
      joeOrderingSource:
        "Exact CSV My Overall Rank prefix, then deterministic Set the Edge fallback",
      opponentOrderingSource: "Complete Set the Edge market ADP",
      projectionSource: "Canonical Set the Edge projections",
      equityModel: "MODEL DRAFT EQUITY",
      trialsNote: "Cancelled early",
      auctionNote: `FAAB budget $${IRON_THRONE_FAAB_BUDGET}`,
      tieBreakNote: "Cancelled",
    },
    recommendationObject: partialRec,
    recommendation: "Study cancelled before completion.",
  };
}
