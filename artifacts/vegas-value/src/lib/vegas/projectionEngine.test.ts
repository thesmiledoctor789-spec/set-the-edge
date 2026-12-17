import { describe, expect, it } from "vitest";
import { buildVegasProjection } from "@/lib/vegas/projectionEngine";
import { buildConsensus } from "@/lib/props/propsFixture";
import { buildLeague } from "@/lib/scoring/league";
import { EMPTY_PROJECTION_STATS } from "@/lib/scoring/types";
import type { PropsPlayer } from "@/lib/props/propsModels";
import type { BookLine } from "@/lib/props/propsModels";

function bk(sportsbook: string, line: number): BookLine {
  return {
    sportsbook,
    line,
    overOdds: -110,
    underOdds: -110,
    lastUpdated: "2026-08-01T00:00:00.000Z",
    source: "seed",
  };
}

const platformStats = {
  ...EMPTY_PROJECTION_STATS,
  rushingYards: 900,
  rushingTds: 7,
  receptions: 55, // platform-only stat (no market)
  receivingYards: 400,
};

describe("projectionEngine - stat mapping", () => {
  it("maps market keys to the right stat fields (multi-book median consensus)", () => {
    const markets: PropsPlayer["markets"] = {
      rushYds: buildConsensus([bk("DK", 1000), bk("FD", 1100), bk("MGM", 1050)]),
      rushTds: buildConsensus([bk("DK", 9), bk("FD", 11)]),
    };
    const proj = buildVegasProjection(
      {
        playerKey: "k",
        name: "Test RB",
        position: "RB",
        nflTeam: "SF",
        props: markets,
        platformStats,
      },
      buildLeague({ scoring: "Half PPR" }),
    );
    // Median of [1000,1050,1100] = 1050 for rushYds.
    expect(proj.stats.rushingYards).toBe(1050);
    // Median of [9,11] = 10 for rushTds.
    expect(proj.stats.rushingTds).toBe(10);
    expect(proj.statSources.rushingYards).toBe("vegas");
    expect(proj.statSources.rushingTds).toBe("vegas");
  });
});

describe("projectionEngine - stat-level fallback + source tags", () => {
  it("fills missing markets from platform stats (never zero) and tags source", () => {
    const markets: PropsPlayer["markets"] = {
      rushYds: buildConsensus([bk("DK", 1200)]),
      // receptions market MISSING → falls back to platform (55).
    };
    const proj = buildVegasProjection(
      {
        playerKey: "k",
        name: "Test RB",
        position: "RB",
        nflTeam: "SF",
        props: markets,
        platformStats,
      },
      buildLeague({ scoring: "Full PPR" }),
    );
    expect(proj.stats.rushingYards).toBe(1200);
    expect(proj.statSources.rushingYards).toBe("vegas");
    // Fallback, not zero.
    expect(proj.stats.receptions).toBe(55);
    expect(proj.statSources.receptions).toBe("platform_fallback");
    expect(proj.coverage.vegasStatCount).toBeGreaterThan(0);
    expect(proj.coverage.fallbackStatCount).toBeGreaterThan(0);
  });
});

describe("projectionEngine - missing stat is unavailable, never zero", () => {
  const league = buildLeague({ scoring: "Full PPR" });

  it("marks a scoring-relevant stat with no market AND no platform value as 'unavailable'", () => {
    const proj = buildVegasProjection(
      {
        playerKey: "k",
        name: "Sparse RB",
        position: "RB",
        nflTeam: "SF",
        props: { rushYds: buildConsensus([bk("DK", 800)]) },
        // Genuinely PARTIAL platform stats: no receptions/recYds/TDs.
        platformStats: { rushingYards: 850 },
      },
      league,
    );
    expect(proj.statSources.rushingYards).toBe("vegas");
    // Missing scoring stats are unavailable, NOT zero-filled.
    expect(proj.statSources.receptions).toBe("unavailable");
    expect(proj.statSources.receivingYards).toBe("unavailable");
    expect(proj.stats.receptions).toBeUndefined();
    expect(proj.stats.receivingYards).toBeUndefined();
    // Coverage surfaces the gap explicitly.
    expect(proj.coverage.unavailableStatCount).toBeGreaterThan(0);
    expect(proj.coverage.scoringStatCount).toBe(6); // RB scoring stats
  });

  it("uses a GENUINE platform value as fallback - which changes rank order vs zero-fill", () => {
    // Both players share identical markets (rushing only). The ONLY difference
    // is that A's platform projection genuinely provides receptions (a big PPR
    // contributor) while B's does not. If a missing stat were zero-filled, A
    // and B would tie; because A's genuine fallback is used and B's stat stays
    // unavailable, A must out-score B.
    const commonMarkets = {
      rushYds: buildConsensus([bk("DK", 900)]),
      rushTds: buildConsensus([bk("DK", 8)]),
    };
    const withReceptions = buildVegasProjection(
      {
        playerKey: "a",
        name: "A",
        position: "RB",
        nflTeam: "SF",
        props: commonMarkets,
        platformStats: { receptions: 70, receivingYards: 500 }, // genuine
      },
      league,
    );
    const withoutReceptions = buildVegasProjection(
      {
        playerKey: "b",
        name: "B",
        position: "RB",
        nflTeam: "SF",
        props: commonMarkets,
        platformStats: {}, // no receptions at all → unavailable
      },
      league,
    );

    expect(withReceptions.statSources.receptions).toBe("platform_fallback");
    expect(withoutReceptions.statSources.receptions).toBe("unavailable");
    // Genuine fallback receptions (70) + recYds add real points → A > B.
    expect(withReceptions.fantasyPoints).toBeGreaterThan(
      withoutReceptions.fantasyPoints,
    );
    // And a present 0 is a REAL zero (distinct from unavailable).
    const presentZero = buildVegasProjection(
      {
        playerKey: "c",
        name: "C",
        position: "RB",
        nflTeam: "SF",
        props: commonMarkets,
        platformStats: { receptions: 0 }, // genuinely zero in the feed
      },
      league,
    );
    expect(presentZero.statSources.receptions).toBe("platform_fallback");
    expect(presentZero.stats.receptions).toBe(0);
  });
});

describe("projectionEngine - scoring formats incl TE premium", () => {
  const teMarkets: PropsPlayer["markets"] = {
    recYds: buildConsensus([bk("DK", 1000)]),
    recTds: buildConsensus([bk("DK", 8)]),
    receptions: buildConsensus([bk("DK", 80)]),
  };
  const input = {
    playerKey: "k",
    name: "Test TE",
    position: "TE",
    nflTeam: "KC",
    props: teMarkets,
    platformStats: EMPTY_PROJECTION_STATS,
  };

  it("scales reception points across Standard/Half/Full PPR", () => {
    const std = buildVegasProjection(input, buildLeague({ scoring: "Standard" }));
    const half = buildVegasProjection(input, buildLeague({ scoring: "Half PPR" }));
    const full = buildVegasProjection(input, buildLeague({ scoring: "Full PPR" }));
    // 80 receptions * (0, 0.5, 1) PPR = +0 / +40 / +80.
    expect(half.fantasyPoints - std.fantasyPoints).toBeCloseTo(40, 5);
    expect(full.fantasyPoints - std.fantasyPoints).toBeCloseTo(80, 5);
  });

  it("adds TE premium bonus only for TEs", () => {
    const full = buildVegasProjection(input, buildLeague({ scoring: "Full PPR" }));
    const tep = buildVegasProjection(
      input,
      buildLeague({ scoring: "Full PPR", tePremium: true, tePremiumBonus: 0.5 }),
    );
    // 80 receptions * 0.5 bonus = +40.
    expect(tep.fantasyPoints - full.fantasyPoints).toBeCloseTo(40, 5);

    // Non-TE unaffected by TE premium.
    const rbInput = { ...input, position: "RB" };
    const rbFull = buildVegasProjection(rbInput, buildLeague({ scoring: "Full PPR" }));
    const rbTep = buildVegasProjection(
      rbInput,
      buildLeague({ scoring: "Full PPR", tePremium: true, tePremiumBonus: 0.5 }),
    );
    expect(rbTep.fantasyPoints).toBeCloseTo(rbFull.fantasyPoints, 5);
  });
});
