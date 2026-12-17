import { describe, expect, it } from "vitest";
import { computeVegasRankings } from "@/lib/vegas/rankings";
import {
  buildVegasProjection,
  type VegasProjection,
} from "@/lib/vegas/projectionEngine";
import { buildConsensus } from "@/lib/props/propsFixture";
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

describe("rankings - Vegas Projection Rank is PURE fantasy points", () => {
  it("higher Vegas FP ALWAYS produces a better (lower) Vegas rank", () => {
    const league = buildLeague({ scoring: "Half PPR", size: 12 });
    const projections: VegasProjection[] = [
      proj("A", "WR", 250),
      proj("B", "RB", 245),
      proj("C", "QB", 240),
      proj("D", "TE", 235),
    ];
    const ranked = computeVegasRankings(projections, league);
    const byKey = new Map(ranked.map((r) => [r.playerKey, r]));
    // Pure FP order regardless of position.
    expect(byKey.get("A")!.overallRank).toBe(1);
    expect(byKey.get("B")!.overallRank).toBe(2);
    expect(byKey.get("C")!.overallRank).toBe(3);
    expect(byKey.get("D")!.overallRank).toBe(4);
    // Monotonic: FP desc ⇒ rank asc, for every pair.
    const sorted = [...ranked].sort((x, y) => x.overallRank - y.overallRank);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i - 1].fantasyPoints).toBeGreaterThanOrEqual(
        sorted[i].fantasyPoints,
      );
    }
  });

  it("Ja'Marr Chase cannot rank below a lower-FP player because of scarcity", () => {
    // Deep WR pool (low scarcity) vs shallow QB pool (high scarcity). Under
    // the OLD VOR-driven rank, a scarce QB could outrank Chase. Now the pure
    // Vegas Rank must follow FP only: Chase (higher FP) outranks the QB.
    const league = buildLeague({
      scoring: "Full PPR",
      size: 12,
      qbSlots: 1,
      rbSlots: 2,
      wrSlots: 3,
      teSlots: 1,
      flexSlots: 1,
    });
    const projections: VegasProjection[] = [
      proj("chase", "WR", 249.4),
      // A high-scarcity QB with LOWER FP than Chase.
      proj("qb", "QB", 240),
    ];
    // Add a deep WR field so WR scarcity/VOR is low.
    for (let i = 0; i < 40; i++) {
      projections.push(proj(`wr${i}`, "WR", 240 - i));
    }
    const ranked = computeVegasRankings(projections, league);
    const byKey = new Map(ranked.map((r) => [r.playerKey, r]));
    // Chase has more FP → strictly better Vegas rank than the QB.
    expect(byKey.get("chase")!.fantasyPoints).toBeGreaterThan(
      byKey.get("qb")!.fantasyPoints,
    );
    expect(byKey.get("chase")!.overallRank).toBeLessThan(
      byKey.get("qb")!.overallRank,
    );
  });

  it("positional ranks are based on Vegas FP", () => {
    const league = buildLeague({ scoring: "Half PPR", size: 12 });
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

  it("Nabers-style off-board markets use platform fallback and change rank", () => {
    const league = buildLeague({ scoring: "Full PPR", size: 12 });
    const book = (line: number) => ({
      sportsbook: "DraftKings",
      line,
      overOdds: -110,
      underOdds: -110,
      lastUpdated: "2026-08-19T17:03:34.000Z",
      source: "bettingpros",
    });
    const platformStats = {
      receptions: 80,
      receivingYards: 1200,
      receivingTds: 7,
    };
    const base = {
      playerKey: "maliknabers|NYG|WR",
      name: "Malik Nabers",
      position: "WR",
      nflTeam: "NYG",
      platformStats,
    };

    const corrected = buildVegasProjection(
      {
        ...base,
        // Current complete snapshot: yards/receptions are unavailable, while
        // receiving TDs has one valid BettingPros line.
        props: { recTds: buildConsensus([book(5.5)]) },
      },
      league,
    );
    const stale = buildVegasProjection(
      {
        ...base,
        props: {
          receptions: buildConsensus([book(51.5)]),
          recYds: buildConsensus([book(675.5)]),
          recTds: buildConsensus([book(4.5)]),
        },
      },
      league,
    );

    expect(corrected.statSources.receptions).toBe("platform_fallback");
    expect(corrected.statSources.receivingYards).toBe("platform_fallback");
    expect(corrected.statSources.receivingTds).toBe("vegas");
    expect(corrected.fantasyPoints).toBeGreaterThan(stale.fantasyPoints);

    const benchmark = proj("benchmark", "WR", 200);
    const correctedRanks = computeVegasRankings([corrected, benchmark], league);
    const staleRanks = computeVegasRankings([stale, benchmark], league);
    expect(
      correctedRanks.find((r) => r.playerKey === corrected.playerKey)!
        .overallRank,
    ).toBe(1);
    expect(
      staleRanks.find((r) => r.playerKey === stale.playerKey)!.overallRank,
    ).toBe(2);
  });
});

describe("rankings - Vegas Draft Value (VOR) is a SEPARATE metric", () => {
  it("draft-value rank uses VOR/scarcity, distinct from pure Vegas rank", () => {
    // 1-team league: 1 QB, 1 RB, no flex. QBs shallow-but-high; RBs deep.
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
      proj("QB2", "QB", 380), // replacement QB high → QB1 VOR = 20
      proj("RB1", "RB", 300),
      proj("RB2", "RB", 200), // replacement RB low → RB1 VOR = 100
    ];
    const ranked = computeVegasRankings(projections, league);
    const byKey = new Map(ranked.map((r) => [r.playerKey, r]));

    // PURE Vegas rank follows FP: QB1 #1, QB2 #2, RB1 #3, RB2 #4.
    expect(byKey.get("QB1")!.overallRank).toBe(1);
    expect(byKey.get("QB2")!.overallRank).toBe(2);
    expect(byKey.get("RB1")!.overallRank).toBe(3);

    // But DRAFT VALUE (VOR) elevates RB1 above QB1 — a SEPARATE ordering.
    expect(byKey.get("RB1")!.vor).toBeGreaterThan(byKey.get("QB1")!.vor);
    expect(byKey.get("RB1")!.draftValueOverallRank).toBe(1);
    expect(byKey.get("QB1")!.draftValueOverallRank).toBe(2);
    // The two metrics genuinely disagree (draft value ≠ projection rank).
    expect(byKey.get("RB1")!.draftValueOverallRank).not.toBe(
      byKey.get("RB1")!.overallRank,
    );
  });
});
