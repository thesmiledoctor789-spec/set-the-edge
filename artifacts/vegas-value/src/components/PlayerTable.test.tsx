import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PlayerTable } from "@/components/PlayerTable";
import { filterRows, sortRows } from "@/lib/vegas/tableView";
import type { BoardPlayer } from "@/lib/vegas/board";
import { EMPTY_PROJECTION_STATS } from "@/lib/scoring/types";
import type { PlatformComparison } from "@/lib/vegas/comparison";

function cmp(diff: number | null, adp: number | null): PlatformComparison {
  return {
    platformPositionRank: adp,
    platformOverallRank: adp,
    platformAdp: adp,
    difference: diff,
    absDifference: diff === null ? null : Math.abs(diff),
    percentileDifference: null,
    overallDifference: diff,
    direction: diff === null ? "neutral" : diff > 0 ? "value" : "overpriced",
    tier: "minimal",
  };
}

function row(name: string, pos: string, overall: number, posRank: number): BoardPlayer {
  return {
    playerKey: `${name}|X|${pos}`,
    name,
    position: pos,
    nflTeam: "X",
    stats: EMPTY_PROJECTION_STATS,
    statSources: {} as BoardPlayer["statSources"],
    fantasyPoints: 300 - overall,
    coverage: { vegasStatCount: 1, fallbackStatCount: 0 },
    vor: 0,
    replacementBaseline: 0,
    overallRank: overall,
    positionRank: posRank,
    draftValueOverallRank: overall,
    draftValuePositionRank: posRank,
    comparisons: { sleeper: cmp(overall - posRank, overall) },
  };
}

const board: BoardPlayer[] = [
  row("Zeta RB", "RB", 1, 1),
  row("Yolo WR", "WR", 2, 1),
  row("Xander QB", "QB", 3, 1),
];

afterEach(cleanup);

describe("PlayerTable — rendering + interaction", () => {
  it("renders one row per player with the focus ADP column", () => {
    render(
      <PlayerTable
        rows={board}
        focusPlatform="sleeper"
        otherPlatforms={["espn"]}
        onRowClick={() => {}}
        onSortClick={() => {}}
      />,
    );
    expect(screen.getByTestId("player-row-Zeta RB|X|RB")).toBeTruthy();
    expect(screen.getByTestId("player-row-Yolo WR|X|WR")).toBeTruthy();
    expect(screen.getByText(/Sleeper ADP/)).toBeTruthy();
  });

  it("fires onRowClick with the clicked player", () => {
    const onRowClick = vi.fn();
    render(
      <PlayerTable
        rows={board}
        focusPlatform="sleeper"
        otherPlatforms={[]}
        onRowClick={onRowClick}
        onSortClick={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId("player-row-Yolo WR|X|WR"));
    expect(onRowClick).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Yolo WR" }),
    );
  });

  it("fires onSortClick when the header sort button is pressed", () => {
    const onSortClick = vi.fn();
    render(
      <PlayerTable
        rows={board}
        focusPlatform="sleeper"
        otherPlatforms={[]}
        onRowClick={() => {}}
        onSortClick={onSortClick}
      />,
    );
    fireEvent.click(screen.getByTestId("sort-toggle"));
    expect(onSortClick).toHaveBeenCalledTimes(1);
  });

  it("shows empty state when filtered to nothing", () => {
    const filtered = filterRows(board, { position: "TE", search: "" });
    render(
      <PlayerTable
        rows={filtered}
        focusPlatform="sleeper"
        otherPlatforms={[]}
        onRowClick={() => {}}
        onSortClick={() => {}}
      />,
    );
    expect(screen.getByText(/No players match/)).toBeTruthy();
  });

  it("renders explicit 'Unavailable' when the focus platform has no ADP", () => {
    // A player with a comparison object but null ADP / null positional rank
    // (spec §3: no valid ADP data → display "Unavailable", never just a dash).
    const noAdp = row("Ghost WR", "WR", 4, 2);
    noAdp.comparisons = { sleeper: cmp(null, null) };
    render(
      <PlayerTable
        rows={[noAdp]}
        focusPlatform="sleeper"
        otherPlatforms={[]}
        onRowClick={() => {}}
        onSortClick={() => {}}
      />,
    );
    const rowEl = screen.getByTestId("player-row-Ghost WR|X|WR");
    // ADP cell, Pos Rank cell, and value badge all read "Unavailable".
    const unavailable = within(rowEl).getAllByText(/Unavailable/);
    expect(unavailable.length).toBeGreaterThanOrEqual(2);
    // Pos rank cell specifically.
    expect(
      within(screen.getByTestId("platform-posrank-Ghost WR|X|WR")).getByText(
        /Unavailable/,
      ),
    ).toBeTruthy();
  });

  it("also shows 'Unavailable' when the focus platform comparison is entirely absent", () => {
    const missing = row("Nobody TE", "TE", 5, 1);
    missing.comparisons = {}; // e.g. Yahoo with no dataset
    render(
      <PlayerTable
        rows={[missing]}
        focusPlatform="sleeper"
        otherPlatforms={[]}
        onRowClick={() => {}}
        onSortClick={() => {}}
      />,
    );
    const rowEl = screen.getByTestId("player-row-Nobody TE|X|TE");
    expect(within(rowEl).getAllByText(/Unavailable/).length).toBeGreaterThanOrEqual(2);
  });

  it("renders rows in the order provided (sorted upstream)", () => {
    const sorted = sortRows(board, "fantasyPoints", "sleeper");
    render(
      <PlayerTable
        rows={sorted}
        focusPlatform="sleeper"
        otherPlatforms={[]}
        onRowClick={() => {}}
        onSortClick={() => {}}
      />,
    );
    const rowsInDom = screen.getAllByTestId(/player-row-/);
    // Highest fantasy points (lowest overall) first → Zeta RB.
    const first = within(rowsInDom[0]).getByText("Zeta RB");
    expect(first).toBeTruthy();
  });
});
