import { describe, expect, it } from "vitest";
import { computeVegasRankings } from "@/lib/vegas/rankings";
import type { VegasProjection } from "@/lib/vegas/projectionEngine";
import { EMPTY_PROJECTION_STATS } from "@/lib/scoring/types";
import { buildLeague } from "@/lib/scoring/league";

function proj(
  key: string,
  position: string,
  fantasyPoints: number,
): VegasProjection {
  return {
    playerKey: key,
    name: key,
    position,
    nflTeam: "XX",
    stats: EMPTY_PROJECTION_STATS,
    statSources: {} as VegasProjection["statSources"],
    fantasyPoints,
    coverage: { vegasStatCount: 0, fallbackStatCount: 0 },
  };
}

describe("rankings — VOR, not raw points", () => {
  it("orders by value over replacement so points order ≠ VOR order", () => {
    // A tiny 1-team league: 1 QB slot, 1 RB slot, no flex.
    // QBs are very high-scoring but shallow after the top one;
    // RBs are lower-scoring but deep. VOR should elevate the RB whose
    // marginal value over its replacement is larger even though a backup QB
    // out-scores it in raw points.
    const league = buildLeague({
      scoring: "Half PPR",
      size: 1,
      qbSlots: 1,
      rbSlots: 1,
      wrSlots: 0,
      teSlots: 0,
      flexSlots: 0,
    });

    const projections: VegasProjection[] = [
      proj("QB1", "QB", 400),
      proj("QB2", "QB", 380), // replacement QB is high → QB1 VOR = 20
      proj("RB1", "RB", 300),
      proj("RB2", "RB", 200), // replacement RB is low → RB1 VOR = 100
    ];

    const ranked = computeVegasRankings(projections, league);
    const byKey = new Map(ranked.map((r) => [r.playerKey, r]));

    // Raw points order: QB1 > QB2 > RB1 > RB2.
    // VOR order: RB1 (100) > QB1 (20) > others (0).
    expect(byKey.get("RB1")!.vor).toBeGreaterThan(byKey.get("QB1")!.vor);
    expect(byKey.get("RB1")!.overallRank).toBe(1);
    expect(byKey.get("QB1")!.overallRank).toBe(2);
    // Despite QB2 out-scoring RB1 in raw points (380 > 300).
    expect(byKey.get("QB2")!.fantasyPoints).toBeGreaterThan(
      byKey.get("RB1")!.fantasyPoints,
    );
    expect(byKey.get("RB1")!.overallRank).toBeLessThan(
      byKey.get("QB2")!.overallRank,
    );
  });

  it("assigns positional ranks in VOR order", () => {
    const league = buildLeague({ scoring: "Half PPR", size: 1 });
    const projections = [
      proj("RBa", "RB", 300),
      proj("RBb", "RB", 250),
      proj("RBc", "RB", 200),
    ];
    const ranked = computeVegasRankings(projections, league);
    const byKey = new Map(ranked.map((r) => [r.playerKey, r]));
    expect(byKey.get("RBa")!.positionRank).toBe(1);
    expect(byKey.get("RBb")!.positionRank).toBe(2);
    expect(byKey.get("RBc")!.positionRank).toBe(3);
  });
});
