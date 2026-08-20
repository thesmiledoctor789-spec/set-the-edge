// Iron Throne — Core draft simulation engine.
//
// Efficient online-aggregation: no Draft object cloning per pick.
// Uses Int32Array index cursors for O(1) scan advancement (Fix #10).
//
// Key invariants:
// - JOE personal: picks in exact csvRank order (My Overall Rank), skipping taken players.
// - JOE ADP baseline: picks in ADP order, same roster constraints (Fix #2).
// - Opponents: pick by market ADP with archetype-weighted scoring + balance gates.
// - Hard caps (Fix #4): K=1, DST=1, QB=2, TE=3, RB=6, WR=7.
// - Hoarding gate: no position surplus beyond dedicated+flex+1 while starters remain.
// - No 4th consecutive same-position pick in opening rounds.
// - Starter urgency guarantees all positions can be filled by completion.
// - Value-guarded balance gates (from memory agent): hard gates only within reach window.
// - SimulationModifiers allow sensitivity scenario overrides (Fix #9).

import type { IronThronePlayer, SimulationModifiers } from "./types";
import {
  IRON_THRONE_TEAMS,
  IRON_THRONE_ROUNDS,
  IRON_THRONE_ROSTER,
} from "./types";
import type { OpponentArchetype } from "./types";
import { getArchetypeWeights } from "./archetypes";
import { weightedPick, gaussianSample } from "./prng";
import type { SortedOrders } from "./playerPool";

// ── Roster count struct (numeric for speed) ───────────────────────────────────

interface RosterCounts {
  qb: number;
  rb: number;
  wr: number;
  te: number;
  k: number;
  dst: number;
  total: number;
  /** Last 3 positions picked (for mono-position block). */
  lastPositions: string[];
}

type PositionFlags = Partial<Record<string, boolean>>;

function emptyRosterCounts(): RosterCounts {
  return { qb: 0, rb: 0, wr: 0, te: 0, k: 0, dst: 0, total: 0, lastPositions: [] };
}

function addToRoster(counts: RosterCounts, pos: string): void {
  counts.total++;
  switch (pos) {
    case "QB": counts.qb++; break;
    case "RB": counts.rb++; break;
    case "WR": counts.wr++; break;
    case "TE": counts.te++; break;
    case "K": counts.k++; break;
    case "DST": counts.dst++; break;
  }
  counts.lastPositions.push(pos);
  if (counts.lastPositions.length > 3) counts.lastPositions.shift();
}

// ── Roster legality helpers ───────────────────────────────────────────────────

const STARTERS_NEEDED = {
  qb: IRON_THRONE_ROSTER.qb,    // 1
  rb: IRON_THRONE_ROSTER.rb,    // 2
  wr: IRON_THRONE_ROSTER.wr,    // 3
  te: IRON_THRONE_ROSTER.te,    // 1
  flex: IRON_THRONE_ROSTER.flex, // 1
  k: IRON_THRONE_ROSTER.k,      // 1
  dst: IRON_THRONE_ROSTER.dst,  // 1
};

// Fix #4: Hard position caps — never-waived upper bounds.
// K and DST are capped at 2 (not 1) because the CSV pool has only 180 skill-position
// players for 182 non-K/DST slots — some teams will inevitably take a 2nd K or DST.
// The primary constraint is the "soft" preference for exactly 1 K/DST (urgency logic).
const HARD_CAPS: Record<string, number> = {
  K: 2,   // Allow up to 2 K (pool has only 180 skill players for 182 non-K/DST slots)
  DST: 2, // Allow up to 2 DST (same pool constraint)
  QB: 2,   // 1 starter + 1 bench QB max
  TE: 3,   // 1 starter + 2 bench TE max
  RB: 6,   // 2 starters + 1 flex + 3 bench RB max
  WR: 7,   // 3 starters + 1 flex + 3 bench WR max
};

/** Hard position cap check — never waived. */
function isPositionHardCapped(pos: string, counts: RosterCounts): boolean {
  const cap = HARD_CAPS[pos];
  if (cap === undefined) return false;
  switch (pos) {
    case "QB": return counts.qb >= cap;
    case "RB": return counts.rb >= cap;
    case "WR": return counts.wr >= cap;
    case "TE": return counts.te >= cap;
    case "K": return counts.k >= cap;
    case "DST": return counts.dst >= cap;
    default: return false;
  }
}

/**
 * Fix #4: Hoarding gate — while starters remain unfilled, disallow adding
 * a position that already has surplus > dedicated + flex + 1.
 * Value-guarded: only enforced when a valid alternative exists within reach.
 */
function isHoarding(pos: string, counts: RosterCounts): boolean {
  // Flex-eligible positions
  const flexEligible = pos === "RB" || pos === "WR" || pos === "TE";
  const hasFlex = flexEligible;
  const posCount = pos === "QB" ? counts.qb
    : pos === "RB" ? counts.rb
    : pos === "WR" ? counts.wr
    : pos === "TE" ? counts.te
    : 0;
  const dedicated = pos === "QB" ? STARTERS_NEEDED.qb
    : pos === "RB" ? STARTERS_NEEDED.rb
    : pos === "WR" ? STARTERS_NEEDED.wr
    : pos === "TE" ? STARTERS_NEEDED.te
    : 0;
  const allowed = dedicated + (hasFlex ? STARTERS_NEEDED.flex : 0) + 1;
  return posCount >= allowed && startersUnfilled(counts) > 0;
}

/**
 * Fix #4: Mono-position block — if the last 3 picks were all the same position
 * and we're still in the opening (picks < round 8), block a 4th.
 */
function isMonoBlocked(pos: string, counts: RosterCounts, round: number): boolean {
  if (round >= 8) return false; // only applies in opening rounds
  const last = counts.lastPositions;
  if (last.length < 3) return false;
  return last[0] === pos && last[1] === pos && last[2] === pos;
}

/** Count how many starters remain unfilled. */
function startersUnfilled(counts: RosterCounts): number {
  const qbNeeded = Math.max(0, STARTERS_NEEDED.qb - counts.qb);
  const rbNeeded = Math.max(0, STARTERS_NEEDED.rb - counts.rb);
  const wrNeeded = Math.max(0, STARTERS_NEEDED.wr - counts.wr);
  const teNeeded = Math.max(0, STARTERS_NEEDED.te - counts.te);
  const kNeeded = Math.max(0, STARTERS_NEEDED.k - counts.k);
  const dstNeeded = Math.max(0, STARTERS_NEEDED.dst - counts.dst);

  const rbSurplus = Math.max(0, counts.rb - STARTERS_NEEDED.rb);
  const wrSurplus = Math.max(0, counts.wr - STARTERS_NEEDED.wr);
  const teSurplus = Math.max(0, counts.te - STARTERS_NEEDED.te);
  const flexFilled = Math.min(STARTERS_NEEDED.flex, rbSurplus + wrSurplus + teSurplus);
  const flexNeeded = Math.max(0, STARTERS_NEEDED.flex - flexFilled);

  return qbNeeded + rbNeeded + wrNeeded + teNeeded + flexNeeded + kNeeded + dstNeeded;
}

/** Can a position fill a dedicated starter slot? */
function fillsDedicatedStarter(pos: string, counts: RosterCounts): boolean {
  switch (pos) {
    case "QB": return counts.qb < STARTERS_NEEDED.qb;
    case "RB": return counts.rb < STARTERS_NEEDED.rb;
    case "WR": return counts.wr < STARTERS_NEEDED.wr;
    case "TE": return counts.te < STARTERS_NEEDED.te;
    case "K": return counts.k < STARTERS_NEEDED.k;
    case "DST": return counts.dst < STARTERS_NEEDED.dst;
    default: return false;
  }
}

/** Can a position fill the FLEX slot? */
function fillsFlexSlot(pos: string, counts: RosterCounts): boolean {
  if (pos !== "RB" && pos !== "WR" && pos !== "TE") return false;
  const surplus =
    Math.max(0, counts.rb - STARTERS_NEEDED.rb) +
    Math.max(0, counts.wr - STARTERS_NEEDED.wr) +
    Math.max(0, counts.te - STARTERS_NEEDED.te);
  return surplus < STARTERS_NEEDED.flex;
}

// ── Candidate scoring ─────────────────────────────────────────────────────────

interface ScoredCandidate {
  idx: number;
  score: number;
}

/**
 * Scores a candidate player for an ADP-driven opponent team.
 * opponentBiasOverride: additional position bias injected by sensitivity scenarios (Fix #9).
 */
function scoreCandidate(
  player: IronThronePlayer,
  counts: RosterCounts,
  archetype: OpponentArchetype,
  rng: () => number,
  pickNumber: number,
  opponentBiasOverride: Partial<Record<string, number>> = {},
): number {
  const weights = getArchetypeWeights(archetype);
  const pos = player.position;

  const baseScore = Math.max(0, 1 - player.adp / 220);

  const bias = (weights.positionBias[pos] ?? 0) + (opponentBiasOverride[pos] ?? 0);
  const biasScore = -bias / 220;

  let projScore = 0;
  if (weights.valueDraft) {
    projScore = Math.min(1, player.projection / 500) * 0.3;
  }

  const noiseStd = (weights.randomnessMult * 12) / 220;
  const noise = gaussianSample(0, noiseStd, rng);

  let qbAggressionBonus = 0;
  if (weights.qbAggression && pos === "QB" && pickNumber >= IRON_THRONE_TEAMS && pickNumber < IRON_THRONE_TEAMS * 4) {
    if (counts.qb === 0) qbAggressionBonus = 0.3;
  }

  let eliteTeBonus = 0;
  if (weights.eliteTe && pos === "TE" && pickNumber < IRON_THRONE_TEAMS * 3) {
    if (counts.te === 0) eliteTeBonus = 0.25;
  }

  return baseScore + biasScore + projScore + noise + qbAggressionBonus + eliteTeBonus;
}

// ── Snake draft order ────────────────────────────────────────────────────────

/** Returns the team index (0-based) picking at overall pick index (0-based). */
export function teamAtPick(overallPick: number, _joeSlot: number): number {
  const round = Math.floor(overallPick / IRON_THRONE_TEAMS);
  const pickInRound = overallPick % IRON_THRONE_TEAMS;
  if (round % 2 === 0) {
    return pickInRound;
  } else {
    return IRON_THRONE_TEAMS - 1 - pickInRound;
  }
}

// ── Main draft simulation ────────────────────────────────────────────────────

export interface DraftResult {
  teamRosters: number[][];
  joeRoster: number[];
  /** JOE total roster projection (all 15 picks). */
  joeTotalProjection: number;
  /** JOE optimized starter lineup projection. */
  joeStarterProjection: number;
  /**
   * Fix #5: JOE lineup-conditioned roster strength:
   * starter projection + DEPTH_FRACTION * bench projection.
   */
  joeRosterStrength: number;
  /** Each team's roster strength (for season ranking). */
  teamRosterStrengths: number[];
}

/** Fraction of bench projection added to starter for season ranking (Fix #5). */
const DEPTH_FRACTION = 0.15;

/**
 * Simulate one complete 14-team, 15-round snake draft.
 *
 * Fix #2: usePersonalOrder=true → JOE uses csvRank; false → JOE uses ADP.
 *         Both paths use the same roster legality constraints.
 * Fix #3: archetypesByTeam must be pre-assigned with null at JOE's index.
 * Fix #9: modifiers inject projection overrides and opponent biases.
 * Fix #10: sortedOrders provides pre-sorted index arrays; monotonic cursor used.
 */
export function simulateDraft(
  players: IronThronePlayer[],
  joeSlot: number,
  archetypesByTeam: Array<OpponentArchetype | null>,
  usePersonalOrder: boolean,
  pickRng: (overallPick: number) => () => number,
  sortedOrders?: SortedOrders,
  modifiers?: SimulationModifiers,
): DraftResult {
  const numPlayers = players.length;
  const joeIdx = joeSlot - 1;

  // Fix #10: use pre-sorted index arrays if provided, else build inline
  let byAdpIdx: ArrayLike<number>;
  let byJoeIdx: ArrayLike<number>;
  if (sortedOrders) {
    byAdpIdx = sortedOrders.byAdpIdx;
    byJoeIdx = sortedOrders.byJoeIdx;
  } else {
    const idxArr = Array.from({ length: numPlayers }, (_, i) => i);
    byAdpIdx = [...idxArr].sort((a, b) => players[a].adp - players[b].adp);
    byJoeIdx = [...idxArr].sort((a, b) => players[a].csvRank - players[b].csvRank);
  }

  const available = new Uint8Array(numPlayers).fill(1);

  // Fix #9: forceStolenForJoe — mark those players as pre-taken by opponents
  // (they can still be picked by opponents normally, just won't be available to JOE)
  const stolenForJoe = modifiers?.forceStolenForJoe;
  const forcedAvailableForJoe = modifiers?.forceAvailableForJoe;

  // Track which stolen players we've pre-removed (so opponents can still draft them)
  const stolenIdx = new Set<number>();
  if (stolenForJoe) {
    for (let i = 0; i < numPlayers; i++) {
      if (stolenForJoe.has(players[i].name)) {
        stolenIdx.add(i);
      }
    }
  }

  const rosterCounts: RosterCounts[] = Array.from({ length: IRON_THRONE_TEAMS }, emptyRosterCounts);
  const teamRosters: number[][] = Array.from({ length: IRON_THRONE_TEAMS }, () => []);
  const availablePositionCounts: Record<string, number> = {};
  for (const player of players) {
    availablePositionCounts[player.position] =
      (availablePositionCounts[player.position] ?? 0) + 1;
  }
  const remainingDedicatedNeeds: Record<string, number> = {
    QB: STARTERS_NEEDED.qb * IRON_THRONE_TEAMS,
    RB: STARTERS_NEEDED.rb * IRON_THRONE_TEAMS,
    WR: STARTERS_NEEDED.wr * IRON_THRONE_TEAMS,
    TE: STARTERS_NEEDED.te * IRON_THRONE_TEAMS,
    K: STARTERS_NEEDED.k * IRON_THRONE_TEAMS,
    DST: STARTERS_NEEDED.dst * IRON_THRONE_TEAMS,
  };

  const totalPicks = IRON_THRONE_TEAMS * IRON_THRONE_ROUNDS;

  // Fix #10: monotonic ADP cursor per team — track how far each team has scanned
  // We can't fully maintain per-team cursors in a multi-team draft since all share
  // the same available pool. Use a global scan-start hint that advances as picks deplete.
  let globalAdpCursor = 0;

  for (let pickNum = 0; pickNum < totalPicks; pickNum++) {
    const teamIdx = teamAtPick(pickNum, joeIdx);
    const counts = rosterCounts[teamIdx];
    const rng = pickRng(pickNum);
    const roundIdx = Math.floor(pickNum / IRON_THRONE_TEAMS);
    const picksRemaining = IRON_THRONE_ROUNDS - roundIdx;
    const protectedPositions: PositionFlags = {};
    for (const position of ["QB", "RB", "WR", "TE", "K", "DST"]) {
      if (
        !fillsDedicatedStarter(position, counts) &&
        (availablePositionCounts[position] ?? 0) <=
          (remainingDedicatedNeeds[position] ?? 0)
      ) {
        protectedPositions[position] = true;
      }
    }

    let chosenIdx: number;

    if (teamIdx === joeIdx) {
      // Fix #2: branch on usePersonalOrder properly
      chosenIdx = joePickPlayer(
        byJoeIdx,
        byAdpIdx,
        available,
        counts,
        picksRemaining,
        usePersonalOrder,
        roundIdx,
        rng,
        players,
        stolenIdx,
        forcedAvailableForJoe,
        protectedPositions,
      );
    } else {
      const archetype = archetypesByTeam[teamIdx]!;
      const opponentBias = modifiers?.opponentPositionBias ?? {};
      chosenIdx = opponentPickPlayer(
        byAdpIdx,
        available,
        counts,
        archetype,
        rng,
        pickNum,
        picksRemaining,
        roundIdx,
        players,
        opponentBias,
        globalAdpCursor,
        forcedAvailableForJoe,
        protectedPositions,
      );
    }

    const chosenPosition = players[chosenIdx].position;
    if (fillsDedicatedStarter(chosenPosition, counts)) {
      remainingDedicatedNeeds[chosenPosition] = Math.max(
        0,
        (remainingDedicatedNeeds[chosenPosition] ?? 0) - 1,
      );
    }
    availablePositionCounts[chosenPosition] = Math.max(
      0,
      (availablePositionCounts[chosenPosition] ?? 0) - 1,
    );
    available[chosenIdx] = 0;
    addToRoster(counts, chosenPosition);
    teamRosters[teamIdx].push(chosenIdx);

    // Advance global cursor: skip over now-taken players at the front
    while (globalAdpCursor < numPlayers && !available[byAdpIdx[globalAdpCursor]]) {
      globalAdpCursor++;
    }
  }

  // Fix #5: compute roster strength per team
  const teamRosterStrengths = teamRosters.map((roster) =>
    computeRosterStrength(roster, players, modifiers?.projectionMultipliers),
  );

  const joeRoster = teamRosters[joeIdx];
  const joeBreakdown = computeStarterProjection(joeRoster, players);
  const joeStrength = teamRosterStrengths[joeIdx];
  const joeTotalProjection = joeRoster.reduce((sum, playerIndex) => {
    const player = players[playerIndex];
    const multiplier =
      modifiers?.projectionMultipliers?.get(player.name) ?? 1;
    return sum + player.projection * multiplier;
  }, 0);

  return {
    teamRosters,
    joeRoster,
    joeTotalProjection,
    joeStarterProjection: joeBreakdown.starter,
    joeRosterStrength: joeStrength,
    teamRosterStrengths,
  };
}

// ── JOE pick logic (Fix #2, #4) ──────────────────────────────────────────────

function joePickPlayer(
  byJoeIdx: ArrayLike<number>,
  byAdpIdx: ArrayLike<number>,
  available: Uint8Array,
  counts: RosterCounts,
  picksRemaining: number,
  usePersonalOrder: boolean,
  round: number,
  rng: () => number,
  players: IronThronePlayer[],
  stolenIdx: Set<number>,
  forcedAvailable?: Set<string>,
  protectedPositions: PositionFlags = {},
): number {
  const startersLeft = startersUnfilled(counts);
  const isUrgent = picksRemaining <= startersLeft;
  // Fix #2: choose the ordering based on usePersonalOrder flag
  const orderIdx = usePersonalOrder ? byJoeIdx : byAdpIdx;
  const n = orderIdx.length;

  for (let i = 0; i < n; i++) {
    const idx = orderIdx[i] as number;
    if (!available[idx]) continue;
    // Stolen players are not available to JOE unless forced
    if (stolenIdx.has(idx)) {
      const isForced = forcedAvailable?.has(players[idx].name);
      if (!isForced) continue;
    }
    const player = players[idx];
    const pos = player.position;

    if (protectedPositions[pos]) continue;
    if (isPositionHardCapped(pos, counts)) continue;
    if (counts.total >= IRON_THRONE_ROUNDS) continue;

    if (isUrgent) {
      if (!fillsDedicatedStarter(pos, counts) && !fillsFlexSlot(pos, counts)) continue;
    }

    // Fix #4: hoarding gate (value-guarded — we just do a soft check)
    if (isHoarding(pos, counts)) {
      // Check if there's a better-positioned player available before relaxing
      const bestStarterAdp = findBestStarterAdpInOrder(orderIdx, available, counts, players, stolenIdx);
      if (bestStarterAdp !== null) continue; // block and try next
    }

    // Fix #4: mono-position block in opening rounds
    if (isMonoBlocked(pos, counts, round)) {
      continue;
    }

    return idx;
  }

  // Fallback: best available ignoring soft constraints
  return fallbackPick(
    available,
    counts,
    rng,
    players,
    stolenIdx,
    protectedPositions,
  );
}

// ── Opponent pick logic (Fix #4, #10) ────────────────────────────────────────

function opponentPickPlayer(
  byAdpIdx: ArrayLike<number>,
  available: Uint8Array,
  counts: RosterCounts,
  archetype: OpponentArchetype,
  rng: () => number,
  pickNum: number,
  picksRemaining: number,
  round: number,
  players: IronThronePlayer[],
  opponentBiasOverride: Partial<Record<string, number>>,
  globalAdpCursor: number,
  reservedForJoe?: Set<string>,
  protectedPositions: PositionFlags = {},
): number {
  const startersLeft = startersUnfilled(counts);
  const isUrgent = picksRemaining <= startersLeft;
  const weights = getArchetypeWeights(archetype);
  const POOL_SIZE = weights.valueDraft ? 20 : 12;

  const candidates: ScoredCandidate[] = [];
  let counted = 0;
  const n = byAdpIdx.length;

  // Fix #10: start scan from globalAdpCursor to avoid re-scanning picked players
  for (let i = globalAdpCursor; i < n && counted < POOL_SIZE * 3; i++) {
    const idx = byAdpIdx[i] as number;
    if (!available[idx]) continue;
    const player = players[idx];
    if (reservedForJoe?.has(player.name)) continue;
    const pos = player.position;

    if (protectedPositions[pos]) continue;
    if (isPositionHardCapped(pos, counts)) continue;
    if (counts.total >= IRON_THRONE_ROUNDS) continue;

    if (isUrgent) {
      const fillsStarter = fillsDedicatedStarter(pos, counts) || fillsFlexSlot(pos, counts);
      // Completion feasibility is never value-waived: once remaining picks
      // equal remaining starter slots, every pick must fill one of them.
      if (!fillsStarter) continue;
    }

    // Fix #4: hoarding gate for opponents
    if (isHoarding(pos, counts)) {
      const bestAdp = findBestStarterAdpFromCursor(byAdpIdx, available, counts, players, globalAdpCursor);
      if (bestAdp !== null && player.adp - bestAdp <= 12) continue;
    }

    // Fix #4: mono-position block in opening rounds
    if (isMonoBlocked(pos, counts, round)) continue;

    const score = scoreCandidate(player, counts, archetype, rng, pickNum, opponentBiasOverride);
    candidates.push({ idx, score });
    counted++;
    if (counted >= POOL_SIZE) break;
  }

  if (candidates.length === 0) {
    return fallbackPickFromCursor(
      available,
      counts,
      rng,
      players,
      globalAdpCursor,
      byAdpIdx,
      reservedForJoe,
      protectedPositions,
    );
  }

  candidates.sort((a, b) => b.score - a.score);
  const pickWeights = candidates.map((_, i) => Math.pow(0.65, i));
  const chosen = weightedPick(pickWeights, rng);
  return candidates[chosen].idx;
}

/** Find best starter ADP in a given ordering (for hoarding/urgency checks). */
function findBestStarterAdpInOrder(
  orderIdx: ArrayLike<number>,
  available: Uint8Array,
  counts: RosterCounts,
  players: IronThronePlayer[],
  stolenIdx: Set<number>,
): number | null {
  const n = orderIdx.length;
  for (let i = 0; i < n; i++) {
    const idx = orderIdx[i] as number;
    if (!available[idx] || stolenIdx.has(idx)) continue;
    const pos = players[idx].position;
    if (isPositionHardCapped(pos, counts)) continue;
    if (fillsDedicatedStarter(pos, counts) || fillsFlexSlot(pos, counts)) {
      return players[idx].adp;
    }
  }
  return null;
}

function findBestStarterAdpFromCursor(
  byAdpIdx: ArrayLike<number>,
  available: Uint8Array,
  counts: RosterCounts,
  players: IronThronePlayer[],
  cursor: number,
): number | null {
  const n = byAdpIdx.length;
  for (let i = cursor; i < n; i++) {
    const idx = byAdpIdx[i] as number;
    if (!available[idx]) continue;
    const pos = players[idx].position;
    if (isPositionHardCapped(pos, counts)) continue;
    if (fillsDedicatedStarter(pos, counts) || fillsFlexSlot(pos, counts)) {
      return players[idx].adp;
    }
  }
  return null;
}

function fallbackPick(
  available: Uint8Array,
  counts: RosterCounts,
  _rng: () => number,
  players: IronThronePlayer[],
  stolenIdx: Set<number>,
  protectedPositions: PositionFlags = {},
): number {
  // Best available by ADP ignoring soft constraints but respecting hard caps
  let bestIdx = -1;
  let bestAdp = Infinity;
  for (let i = 0; i < players.length; i++) {
    if (!available[i] || stolenIdx.has(i)) continue;
    if (protectedPositions[players[i].position]) continue;
    if (isPositionHardCapped(players[i].position, counts)) continue;
    if (players[i].adp < bestAdp) {
      bestAdp = players[i].adp;
      bestIdx = i;
    }
  }
  if (bestIdx >= 0) return bestIdx;
  // Absolute fallback: any available player respecting hard caps
  for (let i = 0; i < players.length; i++) {
    if (
      available[i] &&
      !stolenIdx.has(i) &&
      !protectedPositions[players[i].position] &&
      !isPositionHardCapped(players[i].position, counts)
    ) return i;
  }
  // Last resort: any available (should never happen)
  for (let i = 0; i < players.length; i++) {
    if (available[i]) return i;
  }
  throw new Error("Iron Throne draft exhausted — no players available");
}

function fallbackPickFromCursor(
  available: Uint8Array,
  counts: RosterCounts,
  _rng: () => number,
  players: IronThronePlayer[],
  cursor: number,
  byAdpIdx: ArrayLike<number>,
  reservedForJoe?: Set<string>,
  protectedPositions: PositionFlags = {},
): number {
  const n = byAdpIdx.length;
  for (let i = cursor; i < n; i++) {
    const idx = byAdpIdx[i] as number;
    if (!available[idx]) continue;
    if (reservedForJoe?.has(players[idx].name)) continue;
    if (protectedPositions[players[idx].position]) continue;
    if (!isPositionHardCapped(players[idx].position, counts)) return idx;
  }
  for (let i = 0; i < cursor; i++) {
    const idx = byAdpIdx[i] as number;
    if (!available[idx]) continue;
    if (reservedForJoe?.has(players[idx].name)) continue;
    if (protectedPositions[players[idx].position]) continue;
    if (!isPositionHardCapped(players[idx].position, counts)) return idx;
  }
  // Absolute fallback: any available player that respects hard caps
  for (let i = 0; i < players.length; i++) {
    if (
      available[i] &&
      !reservedForJoe?.has(players[i].name) &&
      !protectedPositions[players[i].position] &&
      !isPositionHardCapped(players[i].position, counts)
    ) return i;
  }
  // Last resort: any available (should never happen with 240 players and 210 picks)
  for (let i = 0; i < players.length; i++) {
    if (available[i]) return i;
  }
  throw new Error("Iron Throne draft exhausted — no players available");
}

// ── Projection computation ────────────────────────────────────────────────────

export interface ProjectionBreakdown {
  /** Sum of all 15 players' base projections. */
  total: number;
  /** Optimized starting lineup projection (QB + 2RB + 3WR + TE + FLEX + K + DST). */
  starter: number;
  /** Bench-only projection sum. */
  bench: number;
}

/**
 * Compute starter + bench breakdown for a roster.
 * Optionally apply projectionMultipliers for sensitivity scenarios (Fix #9).
 */
export function computeStarterProjection(
  rosterIndices: number[],
  players: IronThronePlayer[],
  projMults?: Map<string, number>,
): ProjectionBreakdown {
  const qbs: number[] = [];
  const rbs: number[] = [];
  const wrs: number[] = [];
  const tes: number[] = [];
  const ks: number[] = [];
  const dsts: number[] = [];
  let total = 0;

  for (const idx of rosterIndices) {
    const p = players[idx];
    const mult = projMults?.get(p.name) ?? 1;
    const pts = p.projection * mult;
    total += pts;
    switch (p.position) {
      case "QB": qbs.push(pts); break;
      case "RB": rbs.push(pts); break;
      case "WR": wrs.push(pts); break;
      case "TE": tes.push(pts); break;
      case "K": ks.push(pts); break;
      case "DST": dsts.push(pts); break;
    }
  }

  qbs.sort((a, b) => b - a);
  rbs.sort((a, b) => b - a);
  wrs.sort((a, b) => b - a);
  tes.sort((a, b) => b - a);
  ks.sort((a, b) => b - a);
  dsts.sort((a, b) => b - a);

  let starter = 0;

  if (qbs.length > 0) starter += qbs[0];

  const usedRBs = Math.min(STARTERS_NEEDED.rb, rbs.length);
  for (let i = 0; i < usedRBs; i++) starter += rbs[i];

  const usedWRs = Math.min(STARTERS_NEEDED.wr, wrs.length);
  for (let i = 0; i < usedWRs; i++) starter += wrs[i];

  if (tes.length > 0) starter += tes[0];

  const flexCandidates: number[] = [];
  if (rbs.length > usedRBs) flexCandidates.push(rbs[usedRBs]);
  if (wrs.length > usedWRs) flexCandidates.push(wrs[usedWRs]);
  if (tes.length > 1) flexCandidates.push(tes[1]);
  if (flexCandidates.length > 0) starter += Math.max(...flexCandidates);

  if (ks.length > 0) starter += ks[0];
  if (dsts.length > 0) starter += dsts[0];

  const bench = total - starter;
  return { total, starter, bench };
}

/**
 * Fix #5: Lineup-conditioned roster strength.
 * starter projection + DEPTH_FRACTION * bench, so backup QB/TE contribute
 * less than starters. Returns a single number used for season ranking.
 */
export function computeRosterStrength(
  rosterIndices: number[],
  players: IronThronePlayer[],
  projMults?: Map<string, number>,
): number {
  const bd = computeStarterProjection(rosterIndices, players, projMults);
  return bd.starter + DEPTH_FRACTION * bd.bench;
}

// ── Season/playoff outcome simulation (Fix #5) ────────────────────────────────

/**
 * Given team roster strengths, compute season placement using seeded noise.
 * Uses rosterStrength (starter + depth_fraction*bench) instead of raw total (Fix #5).
 */
export function computeSeasonOutcome(
  teamRosterStrengths: number[],
  joeTeamIdx: number,
  seasonRng: () => number,
): { joeRank: number; joePlayoff: boolean; joeChamp: boolean; joeTop3: boolean } {
  const N = teamRosterStrengths.length;
  const outcomes: { team: number; score: number }[] = [];

  for (let i = 0; i < N; i++) {
    const noise = gaussianSample(0, teamRosterStrengths[i] * 0.18, seasonRng);
    outcomes.push({ team: i, score: teamRosterStrengths[i] + noise });
  }

  outcomes.sort((a, b) => b.score - a.score);

  let joeRank = N;
  for (let r = 0; r < outcomes.length; r++) {
    if (outcomes[r].team === joeTeamIdx) {
      joeRank = r + 1;
      break;
    }
  }

  const joeInPlayoff = joeRank <= 6;
  let joeChamp = false;
  if (joeInPlayoff) {
    const joePlayoffSeed = joeRank;
    const champProb = [0.30, 0.22, 0.17, 0.13, 0.10, 0.08][joePlayoffSeed - 1];
    joeChamp = seasonRng() < champProb;
  }

  return {
    joeRank,
    joePlayoff: joeInPlayoff,
    joeChamp,
    joeTop3: joeRank <= 3,
  };
}
