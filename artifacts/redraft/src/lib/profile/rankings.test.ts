// Complete-ranking invariants (Bug 1 / Bug 2): the resolved Draft Profile must
// ALWAYS cover the entire live pool with unique, contiguous 1..N ranks — no
// player can disappear because of stale ids, dupes, subsets, or a pool swap.
import { describe, expect, it } from "vitest";
import {
  completeRankMap,
  completeRanking,
  consensusRanks,
  deriveRankOverrides,
  rankingDeltaFromAdp,
  type RankablePlayer,
} from "./rankings";

// Two pools that overlap partially — simulates a market/provider swap where
// rankings persisted against POOL_A get resolved against POOL_B (different
// playerIds present). No POOL_B player may vanish.
const POOL_A: RankablePlayer[] = [
  { playerId: "a1", adp: 1 },
  { playerId: "a2", adp: 2 },
  { playerId: "a3", adp: 3 },
  { playerId: "shared1", adp: 4 },
  { playerId: "shared2", adp: 5 },
];
const POOL_B: RankablePlayer[] = [
  { playerId: "shared2", adp: 1.5 },
  { playerId: "shared1", adp: 2.5 },
  { playerId: "b1", adp: 3.5 },
  { playerId: "b2", adp: 4.5 },
  { playerId: "b3", adp: 5.5 },
];

function assertCompleteInvariants(
  order: string[],
  pool: readonly RankablePlayer[],
) {
  const poolIds = pool.map((p) => p.playerId);
  // Full coverage: exactly the pool set, no more, no less.
  expect(order.length).toBe(poolIds.length);
  expect(new Set(order).size).toBe(order.length); // no dupes
  expect(new Set(order)).toEqual(new Set(poolIds)); // same members
  // completeRankMap yields unique, contiguous 1..N ranks.
  const map = completeRankMap(order, pool);
  const ranks = [...map.values()].sort((x, y) => x - y);
  expect(ranks).toEqual(Array.from({ length: poolIds.length }, (_, i) => i + 1));
}

describe("completeRanking invariants", () => {
  it("covers the full pool from an empty/undefined stored list (pristine ADP)", () => {
    const fromEmpty = completeRanking([], POOL_A);
    const fromUndef = completeRanking(undefined, POOL_A);
    // Empty stored list ⇒ pure consensus ADP order.
    expect(fromEmpty).toEqual(["a1", "a2", "a3", "shared1", "shared2"]);
    expect(fromUndef).toEqual(fromEmpty);
    assertCompleteInvariants(fromEmpty, POOL_A);
  });

  it("keeps every player from a stored SUBSET, appending the rest by ADP", () => {
    const order = completeRanking(["shared2", "a2"], POOL_A);
    // Stored subset leads in stored order; remainder follows by ADP.
    expect(order.slice(0, 2)).toEqual(["shared2", "a2"]);
    assertCompleteInvariants(order, POOL_A);
  });

  it("drops STALE ids and DUPES but still covers the full pool", () => {
    const stored = ["ghost", "a3", "a3", "stale2", "a1"];
    const order = completeRanking(stored, POOL_A);
    expect(order).not.toContain("ghost");
    expect(order).not.toContain("stale2");
    expect(order.slice(0, 2)).toEqual(["a3", "a1"]);
    assertCompleteInvariants(order, POOL_A);
  });

  it("survives a POOL SWAP: rankings from pool A keep all pool-B players", () => {
    const storedForA = completeRanking([], POOL_A); // full A order
    // Resolve pool-A rankings against pool B — stale a1/a2/a3 drop, b* append.
    const resolvedForB = completeRanking(storedForA, POOL_B);
    for (const p of POOL_B) expect(resolvedForB).toContain(p.playerId);
    assertCompleteInvariants(resolvedForB, POOL_B);
  });
});

describe("rankingDeltaFromAdp", () => {
  it("shows how much higher the user ranks a player than displayed ADP", () => {
    expect(rankingDeltaFromAdp(75, 50)).toBe(25);
  });

  it("shows how much lower the user ranks a player than displayed ADP", () => {
    expect(rankingDeltaFromAdp(75, 90)).toBe(-15);
  });

  it("rounds the exact decimal difference and keeps near-equal ranks neutral", () => {
    expect(rankingDeltaFromAdp(75.8, 50)).toBe(26);
    expect(rankingDeltaFromAdp(75.4, 75)).toBe(0);
    expect(rankingDeltaFromAdp(75, 75)).toBe(0);
  });

  it("is neutral for an unavailable ADP or invalid user rank", () => {
    expect(rankingDeltaFromAdp(Number.NaN, 50)).toBe(0);
    expect(rankingDeltaFromAdp(75, 0)).toBe(0);
  });
});

describe("deriveRankOverrides", () => {
  it("marks only deviations from consensus", () => {
    const consensus = consensusRanks(POOL_A);
    // Swap the first two (a1↔a2); everyone else keeps their consensus slot.
    const order = ["a2", "a1", "a3", "shared1", "shared2"];
    const overrides = deriveRankOverrides(order, consensus);
    expect(overrides.get("a2")).toBe(1); // consensus #2 → now #1
    expect(overrides.get("a1")).toBe(2); // consensus #1 → now #2
    // Untouched players stay neutral (no override entry).
    expect(overrides.has("a3")).toBe(false);
    expect(overrides.has("shared1")).toBe(false);
    expect(overrides.has("shared2")).toBe(false);
  });
});
