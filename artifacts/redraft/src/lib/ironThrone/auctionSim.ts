// Iron Throne — Blind FAAB bid simulation module.
//
// Fix #1: FAAB budget is $150 (IRON_THRONE_FAAB_BUDGET), not $200.
//   - All bots bid 0..150; clamp at 150.
//   - faabRemaining = 150 - bid.
//   - Tie-breaking is seeded/random per auction (not always JOE-first).
//     ASSUMPTION: on exact tie, a random permutation of tied bidders is drawn
//     using the auction-level RNG. This means $150 bid may not guarantee slot 1
//     if multiple bots also bid $150.
//
// 50k auctions per environment (configurable).
// Slot assignment: highest bidder → slot 1 (best pick), lowest → slot 14.

import type {
  AuctionBidResult,
  AuctionEnvironmentResult,
  AuctionEnvironment,
} from "./types";
import { IRON_THRONE_BIDS, IRON_THRONE_TEAMS, IRON_THRONE_FAAB_BUDGET } from "./types";
import { buildAuctionPrng, mulberry32, hashInts } from "./prng";

// ── Bot bid profiles per environment ─────────────────────────────────────────

/**
 * Returns deterministic 13-integer bot bids for a given environment + auction index.
 * All bids are clamped to [0, IRON_THRONE_FAAB_BUDGET] = [0, 150].
 */
function getBotBids(env: AuctionEnvironment, auctionIdx: number): number[] {
  // Fix #1: base bids scaled to 0..150 budget
  const baseMap: Record<AuctionEnvironment, number[]> = {
    conservative: [45, 55, 50, 65, 40, 60, 75, 35, 70, 30, 85, 30, 55],
    balanced:     [80, 90, 75, 100, 70, 95, 110, 65, 105, 60, 120, 55, 85],
    aggressive:   [110, 120, 105, 130, 100, 115, 135, 95, 130, 90, 140, 85, 120],
    mixed:        [35, 90, 60, 120, 50, 105, 75, 135, 55, 110, 80, 130, 65],
  };

  const base = baseMap[env];
  const rng = buildAuctionPrng(auctionIdx * 31 + envSeed(env), auctionIdx);

  return base.map((b) => {
    // Each bot has ±8 variation, integer only, clamped to [0, 150]
    const variation = Math.floor((rng() - 0.5) * 16);
    return Math.max(0, Math.min(IRON_THRONE_FAAB_BUDGET, b + variation));
  });
}

function envSeed(env: AuctionEnvironment): number {
  const seeds: Record<AuctionEnvironment, number> = {
    conservative: 1111,
    balanced: 2222,
    aggressive: 3333,
    mixed: 4444,
  };
  return seeds[env];
}

// ── Slot table (championship % by slot) ──────────────────────────────────────

const SLOT_CHAMP_TABLE: number[] = [
  0.095, 0.085, 0.082, 0.078, 0.075, 0.072, 0.070,
  0.068, 0.068, 0.070, 0.072, 0.075, 0.078, 0.082,
];

export function getSlotChampTable(): number[] {
  return [...SLOT_CHAMP_TABLE];
}

export function updateSlotChampTable(newTable: number[]): void {
  for (let i = 0; i < Math.min(newTable.length, SLOT_CHAMP_TABLE.length); i++) {
    SLOT_CHAMP_TABLE[i] = newTable[i];
  }
}

// ── Auction simulation ────────────────────────────────────────────────────────

/**
 * Simulate a single auction: JOE bids `joeBid`, 13 bots bid their amounts.
 * Returns JOE's draft slot (1 = first/best pick, 14 = last pick).
 *
 * Fix #1 tie-breaking: exact ties are resolved by a seeded random permutation
 * per auction (not always JOE-first). This means $150 may not guarantee slot 1
 * if bots also cap at $150.
 *
 * @param tieRng - per-auction RNG for random tie-breaking
 */
function simulateOneAuction(
  joeBid: number,
  botBids: number[],
  tieRng: () => number,
): number {
  const allBids: Array<{ bid: number; teamIdx: number }> = [
    { bid: joeBid, teamIdx: 0 },
    ...botBids.map((bid, i) => ({ bid, teamIdx: i + 1 })),
  ];

  // Fix #1: on exact tie, use random tie-breaking (seeded per auction)
  // Assign a random shuffle key to each bidder for tie-breaking
  const withTieKey = allBids.map((entry) => ({
    ...entry,
    tieKey: tieRng(),
  }));

  // Sort: higher bid wins; equal bids broken by random tieKey (ascending = worse)
  withTieKey.sort((a, b) => {
    if (b.bid !== a.bid) return b.bid - a.bid;
    return a.tieKey - b.tieKey; // lower tieKey → higher slot rank (wins tie)
  });

  const joePos = withTieKey.findIndex((r) => r.teamIdx === 0);
  return joePos + 1;
}

function runBidEnvironment(
  joeBid: number,
  env: AuctionEnvironment,
  numAuctions: number,
  globalSeed: number,
): AuctionBidResult {
  const slotCounts = new Array<number>(IRON_THRONE_TEAMS).fill(0);

  for (let i = 0; i < numAuctions; i++) {
    const auctionKey = (globalSeed * 97 + i) % 999983;
    const botBids = getBotBids(env, auctionKey);
    // Fix #1: per-auction tie-break RNG seeded from globalSeed + i
    const tieRng = mulberry32(hashInts(globalSeed, i, 888777));
    const slot = simulateOneAuction(joeBid, botBids, tieRng);
    slotCounts[slot - 1]++;
  }

  const total = numAuctions;
  const slotFreqs = slotCounts.map((c) => c / total);

  let expectedSlot = 0;
  for (let s = 0; s < IRON_THRONE_TEAMS; s++) {
    expectedSlot += (s + 1) * slotFreqs[s];
  }

  let expectedChampionship = 0;
  for (let s = 0; s < IRON_THRONE_TEAMS; s++) {
    expectedChampionship += slotFreqs[s] * SLOT_CHAMP_TABLE[s];
  }

  return {
    bid: joeBid,
    environment: env,
    slotDistribution: slotCounts,
    p1: slotFreqs[0],
    p2: slotFreqs[1],
    p3: slotFreqs[2],
    top5: slotFreqs.slice(0, 5).reduce((a, b) => a + b, 0),
    expectedSlot,
    // Fix #1: faabRemaining = IRON_THRONE_FAAB_BUDGET - bid
    faabRemaining: IRON_THRONE_FAAB_BUDGET - joeBid,
    expectedChampionship,
    auctionsRun: numAuctions,
  };
}

// ── Environment runner ────────────────────────────────────────────────────────

export function runAuctionEnvironment(
  env: AuctionEnvironment,
  numAuctions: number,
  globalSeed: number,
  cancel?: () => boolean,
  progress?: (phase: string, pct: number) => void,
): AuctionEnvironmentResult {
  const bidResults: AuctionBidResult[] = [];
  const bids = [...IRON_THRONE_BIDS];

  for (let bi = 0; bi < bids.length; bi++) {
    if (cancel?.()) break;
    const bid = bids[bi];
    const result = runBidEnvironment(bid, env, numAuctions, globalSeed + bi * 7);
    bidResults.push(result);
    progress?.(`auction/${env}`, (bi + 1) / bids.length);
  }

  // Find optimal bid (max expected championship)
  let optimalBid: number = bids[0];
  let maxChamp = 0;
  for (const r of bidResults) {
    if (r.expectedChampionship > maxChamp) {
      maxChamp = r.expectedChampionship;
      optimalBid = r.bid;
    }
  }

  // Efficiency knee: best marginal return per dollar
  let kneeMaxMarginal = -Infinity;
  let efficiencyKneeBid: number = bids[0];
  for (let i = 1; i < bidResults.length; i++) {
    const dollarIncrease = bids[i] - bids[i - 1];
    if (dollarIncrease <= 0) continue;
    const champGain = bidResults[i].expectedChampionship - bidResults[i - 1].expectedChampionship;
    const marginal = champGain / dollarIncrease;
    if (marginal > kneeMaxMarginal) {
      kneeMaxMarginal = marginal;
      efficiencyKneeBid = bids[i];
    }
  }

  // Marginal stop: last bid with meaningful positive gain
  let marginalStopBid: number = optimalBid;
  for (let i = bidResults.length - 1; i >= 1; i--) {
    const champGain = bidResults[i].expectedChampionship - bidResults[i - 1].expectedChampionship;
    if (champGain > 0.0001) {
      marginalStopBid = bids[i];
      break;
    }
  }

  // Break-even: championship gain per $10 retained FAAB (at optimal bid)
  const optIdx = (bids as number[]).indexOf(optimalBid);
  let breakEvenGainPer10 = 0;
  if (optIdx > 0) {
    const prevResult = bidResults[optIdx - 1];
    const optResult = bidResults[optIdx];
    const dollarsMore = bids[optIdx] - bids[optIdx - 1];
    if (dollarsMore > 0) {
      const champGain = optResult.expectedChampionship - prevResult.expectedChampionship;
      breakEvenGainPer10 = (champGain / dollarsMore) * 10;
    }
  }

  return {
    environment: env,
    bidResults,
    complete: bidResults.length === bids.length,
    optimalBid,
    efficiencyKneeBid,
    marginalStopBid,
    breakEvenGainPer10,
  };
}
