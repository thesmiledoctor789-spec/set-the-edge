import { describe, it, expect } from "vitest";
import type { RankingSetEntry } from "@workspace/api-client-react";
import { computePositionalRanks, marketDifference, sortEntries } from "./ranking-presentation";

const player = (id: string, rank: number, marketRank: number, tierId: string | null = "s", position = "RB", marketPositionRank = marketRank): RankingSetEntry => ({
  canonicalPlayerId: id, rank, marketRank, marketPositionRank, tierId, position,
  playerName: id, team: null, note: null, marketValue: 10, valueStatus: "PROVIDER_VALUE",
});

describe("market comparison basis", () => {
  it("compares RB3 against market RB6 using the full user order, not the filtered search", () => {
    const entries = [player("rb1", 1, 1), player("wr1", 2, 2, "s", "WR"), player("rb2", 3, 3), player("walker", 4, 20, "s", "RB", 6)];
    const positions = computePositionalRanks(entries);
    expect(positions.walker).toBe("RB3");
    expect(marketDifference(entries[3], "position", positions.walker)).toBe(3);
    expect(marketDifference(entries[3], "overall")).toBe(16);
    expect(sortEntries([entries[3]], "difference", true, "position", positions)).toEqual([entries[3]]);
  });
  it("changes difference sorting by basis and keeps untiered players last, including after negative differences", () => {
    const entries = [player("a", 1, 20, "s", "RB", 1), player("b", 2, 5, "s", "RB", 6),
      player("negative", 3, 1, "s", "RB", 2), player("untiered", 4, 200, null)];
    const positions = computePositionalRanks(entries);
    expect(sortEntries(entries, "difference", true).map(e => e.canonicalPlayerId)).toEqual(["a", "b", "negative", "untiered"]);
    expect(sortEntries(entries, "difference", true, "position", positions).map(e => e.canonicalPlayerId)).toEqual(["b", "a", "negative", "untiered"]);
    expect(marketDifference(entries[3])).toBeNull();
    expect(sortEntries(entries, "my_rankings", true)).toBe(entries);
  });
  it("does not invent a position rank when the market rank is missing", () => {
    const entry = { ...player("a", 1, 5), marketPositionRank: null };
    expect(marketDifference(entry, "position", "RB1")).toBeNull();
  });
});
