import { describe, expect, it } from "vitest";
import { filterRows, sortRows } from "@/lib/vegas/tableView";
import type { BoardPlayer } from "@/lib/vegas/board";
import { EMPTY_PROJECTION_STATS } from "@/lib/scoring/types";
import type { PlatformComparison } from "@/lib/vegas/comparison";

function cmp(
  difference: number | null,
  platformAdp: number | null,
): PlatformComparison {
  // Sign convention: POSITIVE difference = value, NEGATIVE = overpriced.
  const direction =
    difference === null ? "neutral" : difference > 0 ? "value" : difference < 0 ? "overpriced" : "neutral";
  return {
    platformPositionRank: null,
    platformOverallRank: null,
    platformAdp,
    difference,
    absDifference: difference === null ? null : Math.abs(difference),
    percentileDifference: null,
    overallDifference: difference,
    direction,
    tier: "minimal",
  };
}

function row(
  name: string,
  position: string,
  nflTeam: string,
  overallRank: number,
  positionRank: number,
  fantasyPoints: number,
  sleeper: PlatformComparison,
): BoardPlayer {
  return {
    playerKey: `${name}|${nflTeam}|${position}`,
    name,
    position,
    nflTeam,
    stats: EMPTY_PROJECTION_STATS,
    statSources: {} as BoardPlayer["statSources"],
    fantasyPoints,
    coverage: { vegasStatCount: 0, fallbackStatCount: 0 },
    vor: 0,
    replacementBaseline: 0,
    overallRank,
    positionRank,
    draftValueOverallRank: overallRank,
    draftValuePositionRank: positionRank,
    comparisons: { sleeper },
  };
}

const rows: BoardPlayer[] = [
  row("Alpha RB", "RB", "ATL", 3, 2, 220, cmp(+4, 30)), // big value (positive)
  row("Bravo WR", "WR", "BUF", 1, 1, 260, cmp(-2, 5)), // overpriced (negative)
  row("Charlie QB", "QB", "CIN", 2, 1, 320, cmp(-6, 12)), // biggest overpriced
  row("Delta RB", "RB", "DAL", 4, 3, 180, cmp(null, null)), // no adp
];

describe("tableView - filtering", () => {
  it("filters by position", () => {
    const out = filterRows(rows, { position: "RB", search: "" });
    expect(out.map((r) => r.name)).toEqual(["Alpha RB", "Delta RB"]);
  });

  it("filters by search over name and team (case-insensitive)", () => {
    expect(filterRows(rows, { position: "ALL", search: "buf" }).map((r) => r.name)).toEqual([
      "Bravo WR",
    ]);
    expect(filterRows(rows, { position: "ALL", search: "charlie" }).map((r) => r.name)).toEqual([
      "Charlie QB",
    ]);
  });

  it("ALL + empty search returns everything", () => {
    expect(filterRows(rows, { position: "ALL", search: "" })).toHaveLength(4);
  });
});

describe("tableView - sorting", () => {
  it("vegasRank ascending", () => {
    expect(sortRows(rows, "vegasRank", "sleeper").map((r) => r.overallRank)).toEqual([
      1, 2, 3, 4,
    ]);
  });

  it("largestValue puts most-POSITIVE difference first (Vegas higher = value)", () => {
    expect(sortRows(rows, "largestValue", "sleeper")[0].name).toBe("Alpha RB");
  });

  it("largestOvervaluation puts most-NEGATIVE difference first (Vegas lower)", () => {
    expect(sortRows(rows, "largestOvervaluation", "sleeper")[0].name).toBe(
      "Charlie QB",
    );
  });

  it("absDiff orders by magnitude regardless of sign", () => {
    // |6| Charlie > |−4| Alpha > |2| Bravo > null Delta.
    expect(sortRows(rows, "absDiff", "sleeper").map((r) => r.name)).toEqual([
      "Charlie QB",
      "Alpha RB",
      "Bravo WR",
      "Delta RB",
    ]);
  });

  it("adp sorts ascending and pushes missing ADP to the end", () => {
    expect(sortRows(rows, "adp", "sleeper").map((r) => r.name)).toEqual([
      "Bravo WR",
      "Charlie QB",
      "Alpha RB",
      "Delta RB",
    ]);
  });

  it("fantasyPoints descending", () => {
    expect(sortRows(rows, "fantasyPoints", "sleeper")[0].name).toBe("Charlie QB");
  });

  it("does not mutate the input array", () => {
    const before = rows.map((r) => r.name);
    sortRows(rows, "fantasyPoints", "sleeper");
    expect(rows.map((r) => r.name)).toEqual(before);
  });
});
