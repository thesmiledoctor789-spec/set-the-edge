// Snake-order layout math for the visual Draft Board grid.
import { describe, expect, it } from "vitest";
import {
  boardCellKey,
  buildBoardIndex,
  coordForOverallPick,
  isReverseRound,
  overallPickAt,
} from "@/lib/draft/boardLayout";
import type { DraftPick, Player } from "@/lib/draft/models";

function makePick(
  over: Partial<DraftPick> & { teamId: string; round: number },
): DraftPick {
  const player: Player = {
    playerId: over.player?.playerId ?? `p-${over.teamId}-${over.round}`,
    name: over.player?.name ?? "Player",
    position: over.player?.position ?? "RB",
    nflTeam: over.player?.nflTeam ?? "FA",
    adp: over.player?.adp ?? 100,
    byeWeek: over.player?.byeWeek ?? 0,
    defaultProjection: over.player?.defaultProjection ?? {
      source: "test",
      stats: {} as never,
    },
    draftedByTeamId: over.teamId,
    customProjection: null,
    activeProjection: over.player?.activeProjection ?? {
      source: "test",
      stats: {} as never,
    },
  };
  return {
    overallPick: over.overallPick ?? 1,
    round: over.round,
    pickInRound: over.pickInRound ?? 1,
    teamId: over.teamId,
    player,
    isKeeper: over.isKeeper ?? false,
  };
}

describe("boardLayout snake mapping", () => {
  const teamCount = 12;

  it("round 1 fills columns left-to-right", () => {
    expect(coordForOverallPick(1, teamCount)).toEqual({
      round: 1,
      column: 1,
      draftSlot: 1,
    });
    expect(coordForOverallPick(12, teamCount)).toEqual({
      round: 1,
      column: 12,
      draftSlot: 12,
    });
  });

  it("round 2 (reverse) keeps teams in fixed columns but reverses pick order", () => {
    // Overall pick 13 is the first pick of round 2 and belongs to slot 12.
    expect(coordForOverallPick(13, teamCount)).toEqual({
      round: 2,
      column: 12,
      draftSlot: 12,
    });
    // Last pick of round 2 belongs to slot 1.
    expect(coordForOverallPick(24, teamCount)).toEqual({
      round: 2,
      column: 1,
      draftSlot: 1,
    });
  });

  it("round 3 goes forward again", () => {
    expect(coordForOverallPick(25, teamCount)).toEqual({
      round: 3,
      column: 1,
      draftSlot: 1,
    });
  });

  it("isReverseRound flips on even rounds", () => {
    expect(isReverseRound(1)).toBe(false);
    expect(isReverseRound(2)).toBe(true);
    expect(isReverseRound(3)).toBe(false);
  });

  it("overallPickAt is the inverse of coordForOverallPick", () => {
    for (let overall = 1; overall <= teamCount * 15; overall++) {
      const { round, draftSlot } = coordForOverallPick(overall, teamCount);
      expect(overallPickAt(round, draftSlot, teamCount)).toBe(overall);
    }
  });

  it("each round/slot combination maps to a unique overall pick", () => {
    const seen = new Set<number>();
    for (let round = 1; round <= 15; round++) {
      for (let slot = 1; slot <= teamCount; slot++) {
        const overall = overallPickAt(round, slot, teamCount);
        expect(seen.has(overall)).toBe(false);
        seen.add(overall);
      }
    }
    expect(seen.size).toBe(teamCount * 15);
  });

  it("works for odd team counts", () => {
    const n = 5;
    expect(coordForOverallPick(6, n)).toEqual({
      round: 2,
      column: 5,
      draftSlot: 5,
    });
    expect(coordForOverallPick(10, n)).toEqual({
      round: 2,
      column: 1,
      draftSlot: 1,
    });
    expect(overallPickAt(2, 5, n)).toBe(6);
  });

  it("validates arguments", () => {
    expect(() => coordForOverallPick(0, teamCount)).toThrow();
    expect(() => coordForOverallPick(1, 0)).toThrow();
    expect(() => overallPickAt(1, 13, teamCount)).toThrow();
  });
});

describe("buildBoardIndex authoritative placement", () => {
  it("places a pick by (round, teamId) regardless of overallPick value", () => {
    // A keeper for team-3 in round 2 whose provider overallPick (99) does NOT
    // match the local snake slot. It must still land in team-3 / round 2.
    const keeper = makePick({
      teamId: "team-3",
      round: 2,
      overallPick: 99,
      isKeeper: true,
      player: { playerId: "star", name: "Star", position: "WR" } as Player,
    });
    const { index, conflicts } = buildBoardIndex({
      draftHistory: [keeper],
      teamCount: 12,
    });
    expect(conflicts).toHaveLength(0);
    expect(index.get(boardCellKey(2, "team-3"))).toBe(keeper);
    // The snake-slot overall for team-3 round 2 (14) must NOT be used as a key.
    expect(index.has(boardCellKey(2, "team-99"))).toBe(false);
  });

  it("derives round from overallPick when pick.round is missing", () => {
    const pick = makePick({ teamId: "team-1", round: 0, overallPick: 25 });
    // round 0 → falsy → derive: ceil(25/12) = 3.
    const { index } = buildBoardIndex({
      draftHistory: [pick],
      teamCount: 12,
    });
    expect(index.get(boardCellKey(3, "team-1"))).toBe(pick);
  });

  it("resolves duplicate-cell conflicts: first wins, later collected", () => {
    const first = makePick({
      teamId: "team-5",
      round: 4,
      overallPick: 41,
      player: { playerId: "a", name: "First", position: "RB" } as Player,
    });
    const second = makePick({
      teamId: "team-5",
      round: 4,
      overallPick: 500,
      player: { playerId: "b", name: "Second", position: "TE" } as Player,
    });
    const { index, conflicts } = buildBoardIndex({
      draftHistory: [first, second],
      teamCount: 12,
    });
    expect(index.get(boardCellKey(4, "team-5"))).toBe(first);
    expect(conflicts).toEqual([second]);
    // The conflicting pick is never placed in any other cell.
    const placed = [...index.values()];
    expect(placed).not.toContain(second);
  });

  it("indexes a normal snake draft correctly", () => {
    const history = [
      makePick({ teamId: "team-1", round: 1, overallPick: 1 }),
      makePick({ teamId: "team-2", round: 1, overallPick: 2 }),
      makePick({ teamId: "team-2", round: 2, overallPick: 3 }),
      makePick({ teamId: "team-1", round: 2, overallPick: 4 }),
    ];
    const { index, conflicts } = buildBoardIndex({
      draftHistory: history,
      teamCount: 2,
    });
    expect(conflicts).toHaveLength(0);
    expect(index.size).toBe(4);
    expect(index.get(boardCellKey(1, "team-1"))?.overallPick).toBe(1);
    expect(index.get(boardCellKey(2, "team-1"))?.overallPick).toBe(4);
  });
});
