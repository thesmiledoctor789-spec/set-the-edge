import { describe, expect, it } from "vitest";
import { rankTone, standingsByWeek, teamValues } from "@/components/league/teamValues";
import { playerGameLog } from "@/components/league/LeaguePlayers";

const player = (id: string, position: string, value: number, starter: boolean) => ({ id, providerPlayerId: id, canonicalPlayerId: id, displayName: id, position, nflTeam: "DAL", rosterStatus: starter ? "STARTER" : "BENCH", lineupStatus: starter ? "STARTER" : "BENCH", marketValueStatus: "VALUE", marketValue: value, draftIquMarketValue: value, providerMarketValue: value });
const overview = {
  teams: [{ id: "A", name: "Alpha", managerName: "a" }, { id: "B", name: "Bravo", managerName: null }, { id: "C", name: "Charlie", managerName: null }, { id: "D", name: "Delta", managerName: null }],
  rosters: [
    { teamId: "A", players: [player("a1", "QB", 1000, true), player("a2", "RB", 4000, true), player("a3", "WR", 500, false), player("a4", "K", 900, true)] },
    { teamId: "B", players: [player("b1", "QB", 3000, true), player("b2", "RB", 1000, false), player("b3", "TE", 2500, true)] },
  ],
  matchups: [
    { week: 1, completionState: "COMPLETE", participants: [{ teamId: "A", teamName: "Alpha", score: 100, lineup: [{ providerPlayerId: "a1", lineupStatus: "STARTER", points: 20 }] }, { teamId: "B", teamName: "Bravo", score: 90, lineup: [] }] },
    { week: 1, completionState: "COMPLETE", participants: [{ teamId: "C", score: 120, lineup: [] }, { teamId: "D", score: 80, lineup: [] }] },
    { week: 2, completionState: "COMPLETE", participants: [{ teamId: "A", teamName: "Alpha", score: 70, lineup: [{ providerPlayerId: "a1", lineupStatus: "BENCH", points: 5 }] }, { teamId: "D", score: 95, lineup: [] }] },
    { week: 2, completionState: "COMPLETE", participants: [{ teamId: "B", score: 130, lineup: [] }, { teamId: "C", score: 60, lineup: [] }] },
    { week: 3, completionState: "IN_PROGRESS", participants: [{ teamId: "A", score: 10, lineup: [] }, { teamId: "C", score: 0, lineup: [] }] },
  ],
} as never;

describe("league team values", () => {
  it("totals each roster by position and by starters and bench, and ranks teams", () => {
    const [first, second] = teamValues(overview);
    // Starters are the most valuable lineup the league's settings allow, not whoever was set that week.
    expect([first.name, first.total, first.starters, first.bench]).toEqual(["Bravo", 6500, 6500, 0]);
    expect([second.name, second.total, second.byPosition.RB]).toEqual(["Alpha", 5500, 4000]); // the kicker is not counted
    expect([first.rank, second.rank]).toEqual([1, 2]);
    expect([second.positionRank.RB, second.positionRank.QB, first.positionRank.TE]).toEqual([1, 2, 1]);
    expect(first.players.QB[0].id).toBe("b1");
  });

  it("tracks the standings after each finished week only", () => {
    const weeks = standingsByWeek(overview);
    expect(weeks.map((w) => w.week)).toEqual([1, 2]);
    expect(weeks[0].ranks).toEqual({ C: 1, A: 2, B: 3, D: 4 });
    // All 1-1 after week two: points for breaks the tie.
    expect(weeks[1].ranks).toEqual({ B: 1, C: 2, D: 3, A: 4 });
  });

  it("colours ranks by thirds of the league", () => {
    expect([rankTone(1, 12), rankTone(4, 12), rankTone(5, 12), rankTone(8, 12), rankTone(9, 12)]).toEqual(["good", "good", "mid", "mid", "bad"]);
  });

  it("builds a player's week-by-week log from synced lineups", () => {
    expect(playerGameLog(overview, "a1")).toEqual([
      { week: 1, teamName: "Alpha", started: true, points: 20 },
      { week: 2, teamName: "Alpha", started: false, points: 5 },
    ]);
  });
});

import { bestLineup, isFinalMatchup, swingGames, winChance } from "@/components/league/teamValues";

describe("best lineup by value", () => {
  it("fills dedicated spots, then flex, then superflex, and leaves the rest on the bench", () => {
    const roster = [player("q1", "QB", 900, false), player("q2", "QB", 800, false), player("r1", "RB", 700, false), player("r2", "RB", 600, false), player("r3", "RB", 500, false), player("w1", "WR", 400, false), player("t1", "TE", 300, false), player("t2", "TE", 450, false)] as never;
    const lineup = bestLineup(roster, { qbSlots: 1, rbSlots: 2, wrSlots: 1, teSlots: 1, flexSlots: 1, superflex: false });
    expect([...lineup].sort()).toEqual(["q1", "r1", "r2", "r3", "t2", "w1"]);
    expect(bestLineup(roster, { qbSlots: 1, rbSlots: 2, wrSlots: 1, teSlots: 1, flexSlots: 1, superflex: true }).has("q2")).toBe(true);
  });

  it("counts a week as final by the sync's judgement, not the raw state", () => {
    expect(isFinalMatchup({ completionState: "UNKNOWN", effectiveFinalization: { completionState: "COMPLETE", structurallyValid: true, sameSeason: true } })).toBe(true);
    expect(isFinalMatchup({ completionState: "COMPLETE", effectiveFinalization: { completionState: "IN_PROGRESS" } })).toBe(false);
    expect(isFinalMatchup({ completionState: "COMPLETE" })).toBe(true);
  });
});

describe("matchup helpers", () => {
  const weeks = (scores: Record<string, number[]>) => ({
    teams: Object.keys(scores).map((id) => ({ id, name: id })),
    matchups: scores.A.flatMap((_, i) => [
      { week: i + 1, completionState: "COMPLETE", participants: [{ teamId: "A", score: scores.A[i] }, { teamId: "B", score: scores.B[i] }] },
      { week: i + 1, completionState: "COMPLETE", participants: [{ teamId: "C", score: scores.C[i] }, { teamId: "D", score: scores.D[i] }] },
    ]),
  }) as never;

  it("gives the higher-scoring team the better win chance, from earlier weeks only", () => {
    const league = weeks({ A: [130, 125, 135, 60], B: [100, 95, 105, 200], C: [110, 110, 110, 110], D: [110, 111, 109, 110] });
    expect(winChance(league, "A", "B", 3)).toBeNull(); // two games each is not enough
    const chance = winChance(league, "A", "B", 4)!;
    expect(chance).toBeGreaterThan(0.9);
    expect(winChance(league, "B", "A", 4)! + chance).toBeCloseTo(1, 5);
    expect(winChance(league, "C", "D", 4)!).toBeCloseTo(0.5, 1);
  });

  it("finds losses with a top-half score and wins with a bottom-half score", () => {
    const league = weeks({ A: [120, 80, 100], B: [130, 70, 90], C: [90, 110, 95], D: [60, 100, 85] });
    // Week 1: A scored 2nd of 4 and lost. Week 2: A scored 3rd of 4 and won. Week 3: A was top and won.
    expect(swingGames(league, "A").map((g) => [g.week, g.kind, g.leagueRank])).toEqual([[1, "TOUGH_LOSS", 2], [2, "LUCKY_WIN", 3]]);
    // D scored second-best in week 2 but drew the top scorer.
    expect(swingGames(league, "D").map((g) => [g.week, g.kind, g.leagueRank])).toEqual([[2, "TOUGH_LOSS", 2]]);
  });
});

import { withByeWeek } from "@/components/league/LeaguePlayers";
describe("game log", () => {
  it("adds a bye row where one week is missing", () => {
    expect(withByeWeek([{ week: 7 }, { week: 5 }, { week: 4 }]).map((g) => ("bye" in g ? `bye${g.week}` : g.week))).toEqual([4, 5, "bye6", 7]);
    // A longer gap is an absence, not a bye.
    expect(withByeWeek([{ week: 1 }, { week: 4 }])).toHaveLength(2);
  });
});

import { powerRankingsByWeek } from "@/components/league/teamValues";
describe("power rankings by week", () => {
  it("ranks by record, lineup strength and points, week by week", () => {
    const game = (week: number, a: [string, number], b: [string, number]) => ({ week, completionState: "COMPLETE", participants: [{ teamId: a[0], score: a[1], lineup: [] }, { teamId: b[0], score: b[1], lineup: [] }] });
    const league = { teams: ["A", "B", "C", "D"].map((id) => ({ id, name: id })), matchups: [game(1, ["A", 120], ["B", 100]), game(1, ["C", 90], ["D", 80]), game(2, ["A", 70], ["D", 150]), game(2, ["B", 140], ["C", 60])] } as never;
    const weeks = powerRankingsByWeek(league);
    expect(weeks.map((w) => w.week)).toEqual([1, 2]);
    // Week 1: A and C both won; A scored more.
    expect(weeks[0].ranks).toEqual({ A: 1, C: 2, B: 3, D: 4 });
    // After week 2 all but C are 1-1; B (240) and D (230) lead on points, A (190) next, C (0-... 1-1 with 150) last.
    expect([weeks[1].ranks.B, weeks[1].ranks.D, weeks[1].ranks.A, weeks[1].ranks.C]).toEqual([1, 2, 3, 4]);
  });
});
