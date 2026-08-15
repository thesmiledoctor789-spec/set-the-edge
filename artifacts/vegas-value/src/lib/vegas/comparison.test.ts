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
  };
}

function adp(key: string, position: string, value: number): AdpEntry {
  return { playerKey: key, name: key, position, nflTeam: "XX", adp: value };
}

describe("comparison — direction signs per spec", () => {
  // Sleeper RBs by ADP: RB1..RB7 in ADP order.
  const adpEntries: AdpEntry[] = [
    adp("gibbs", "RB", 1),
    adp("bijan", "RB", 2),
    adp("cook", "RB", 3),
    adp("cmc", "RB", 4),
    adp("someone", "RB", 5),
    adp("another", "RB", 6),
    adp("taylor", "RB", 7),
  ];
  const keys = new Set(adpEntries.map((e) => e.playerKey));
  const maps = buildAdpRankMaps(adpEntries, keys);

  it("Cook: Vegas RB5 vs Sleeper RB3 → +2 (Vegas lower / overpriced)", () => {
    const cmp = comparePlayer(ranked("cook", "RB", 5), maps);
    expect(cmp.platformPositionRank).toBe(3);
    expect(cmp.difference).toBe(2);
    expect(cmp.direction).toBe("overpriced");
  });

  it("Taylor: Vegas RB4 vs Sleeper RB7 → -3 (Vegas higher / value)", () => {
    const cmp = comparePlayer(ranked("taylor", "RB", 4), maps);
    expect(cmp.platformPositionRank).toBe(7);
    expect(cmp.difference).toBe(-3);
    expect(cmp.direction).toBe("value");
  });

  it("returns neutral when the platform has no ADP for the player", () => {
    const cmp = comparePlayer(ranked("ghost", "RB", 1), maps);
    expect(cmp.platformPositionRank).toBeNull();
    expect(cmp.difference).toBeNull();
    expect(cmp.direction).toBe("neutral");
  });
});

describe("comparison — disagreement tiers", () => {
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
