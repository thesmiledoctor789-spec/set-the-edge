import { describe, expect, it } from "vitest";
import {
  buildAdpRankMaps,
  classifyTier,
  comparePlayer,
  DEFAULT_TIERS,
} from "@/lib/vegas/comparison";
import type { RankedPlayer } from "@/lib/vegas/rankings";
import type { AdpEntry } from "@/lib/market/marketModels";
import { EMPTY_PROJECTION_STATS } from "@/lib/scoring/types";

function ranked(
  key: string,
  position: string,
  positionRank: number,
  overallRank = positionRank,
): RankedPlayer {
  return {
    playerKey: key,
    name: key,
    position,
    nflTeam: "XX",
    stats: EMPTY_PROJECTION_STATS,
    statSources: {} as RankedPlayer["statSources"],
    fantasyPoints: 0,
    coverage: { vegasStatCount: 0, fallbackStatCount: 0 },
    vor: 0,
    replacementBaseline: 0,
    overallRank,
    positionRank,
    draftValueOverallRank: overallRank,
    draftValuePositionRank: positionRank,
  };
}

function adp(key: string, position: string, value: number): AdpEntry {
  return { playerKey: key, name: key, position, nflTeam: "XX", adp: value };
}

// Spec section 2 verbatim example.
// Sleeper ADP order: RB1 Gibbs, RB2 Bijan, RB3 Cook, RB4 CMC, RB5 Taylor.
// Vegas order:       RB1 Bijan, RB2 Gibbs, RB3 CMC,  RB4 Taylor, RB5 Cook.
// difference = platformPositionRank − vegasPositionRank
//   Bijan  +1 (value), Gibbs −1 (overpriced), CMC +1 (value),
//   Taylor +1 (value), Cook −2 (overpriced).
describe("comparison - spec section-2 RB example (signed direction)", () => {
  const adpEntries: AdpEntry[] = [
    adp("gibbs", "RB", 1), // Sleeper RB1
    adp("bijan", "RB", 2), // Sleeper RB2
    adp("cook", "RB", 3), // Sleeper RB3
    adp("cmc", "RB", 4), // Sleeper RB4
    adp("taylor", "RB", 5), // Sleeper RB5
  ];
  const maps = buildAdpRankMaps(adpEntries);

  const cases: Array<[string, number, number, string]> = [
    // name, VegasPosRank, expectedDiff, expectedDirection
    ["bijan", 1, +1, "value"],
    ["gibbs", 2, -1, "overpriced"],
    ["cmc", 3, +1, "value"],
    ["taylor", 4, +1, "value"],
    ["cook", 5, -2, "overpriced"],
  ];

  for (const [name, vegasRank, expDiff, expDir] of cases) {
    it(`${name}: Vegas RB${vegasRank} → ${expDiff >= 0 ? "+" : ""}${expDiff} (${expDir})`, () => {
      const cmp = comparePlayer(ranked(name, "RB", vegasRank), maps);
      expect(cmp.difference).toBe(expDiff);
      expect(cmp.direction).toBe(expDir);
    });
  }
});

describe("comparison - sign convention + zero-bug guardrails", () => {
  const adpEntries: AdpEntry[] = [
    adp("a", "RB", 1),
    adp("b", "RB", 2),
    adp("c", "RB", 3),
    adp("d", "RB", 4),
    adp("e", "RB", 5),
    adp("f", "RB", 6),
    adp("g", "RB", 7),
  ];
  const maps = buildAdpRankMaps(adpEntries);

  it("POSITIVE = Vegas ranks HIGHER than market (value)", () => {
    // Vegas RB4, market RB7 → +3 value.
    const cmp = comparePlayer(ranked("g", "RB", 4), maps);
    expect(cmp.platformPositionRank).toBe(7);
    expect(cmp.difference).toBe(3);
    expect(cmp.direction).toBe("value");
  });

  it("NEGATIVE = Vegas ranks LOWER than market (overpriced)", () => {
    // Vegas RB5, market RB3 → -2 overpriced.
    const cmp = comparePlayer(ranked("c", "RB", 5), maps);
    expect(cmp.platformPositionRank).toBe(3);
    expect(cmp.difference).toBe(-2);
    expect(cmp.direction).toBe("overpriced");
  });

  it("never displays 0 when the ranks genuinely differ", () => {
    // Vegas RB1, market RB2 → +1, NOT 0.
    const cmp = comparePlayer(ranked("b", "RB", 1), maps);
    expect(cmp.difference).toBe(1);
    expect(cmp.difference).not.toBe(0);
  });

  it("displays 0 only when the ranks genuinely match", () => {
    const cmp = comparePlayer(ranked("c", "RB", 3), maps);
    expect(cmp.difference).toBe(0);
    expect(cmp.direction).toBe("neutral");
  });

  it("computes platform ranks over the FULL dataset, not a Vegas-filtered subset", () => {
    // Only 'g' is 'Vegas-ranked' here, but its platform positional rank must
    // still be RB7 (its true ADP order), NOT compressed to RB1.
    const cmp = comparePlayer(ranked("g", "RB", 1), maps);
    expect(cmp.platformPositionRank).toBe(7);
    expect(cmp.difference).toBe(6); // 7 − 1, value
  });

  it("returns neutral when the platform has no ADP for the player", () => {
    const cmp = comparePlayer(ranked("ghost", "RB", 1), maps);
    expect(cmp.platformPositionRank).toBeNull();
    expect(cmp.difference).toBeNull();
    expect(cmp.direction).toBe("neutral");
  });
});

describe("comparison - disagreement tiers", () => {
  it("classifies default tiers 0-2 / 3-5 / 6-10 / >10", () => {
    expect(classifyTier(0)).toBe("minimal");
    expect(classifyTier(2)).toBe("minimal");
    expect(classifyTier(3)).toBe("moderate");
    expect(classifyTier(5)).toBe("moderate");
    expect(classifyTier(6)).toBe("significant");
    expect(classifyTier(10)).toBe("significant");
    expect(classifyTier(11)).toBe("major");
  });

  it("honors configurable thresholds", () => {
    const tiers = { minimal: 1, moderate: 3, significant: 5 };
    expect(classifyTier(2, tiers)).toBe("moderate");
    expect(classifyTier(6, tiers)).toBe("major");
  });

  it("uses the default tiers constant", () => {
    expect(DEFAULT_TIERS).toEqual({ minimal: 2, moderate: 5, significant: 10 });
  });
});
