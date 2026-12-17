import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgres://unused:unused@localhost:5432/unused";
const { applyUserRanking, buildBoard, evaluateOnBoard, parseCalculatorSettings, DEFAULT_SETTINGS } = await import("../src/lib/valuation/calculator");

function market() {
  const players: Array<{ canonicalPlayerId: string; playerName: string; position: string; team: string | null; baselineValue: number }> = [];
  const stats: Array<{ athleteId: string; displayName: string; position: "QB" | "RB" | "WR" | "TE"; team: null; stats: Record<string, number> & { games: number } }> = [];
  const add = (id: string, position: "QB" | "RB" | "WR" | "TE", value: number, line: Record<string, number>) => {
    players.push({ canonicalPlayerId: id, playerName: `Player ${id}`, position, team: "DAL", baselineValue: value });
    stats.push({ athleteId: `e-${id}`, displayName: `Player ${id}`, position, team: null, stats: { games: 10, ...line } });
  };
  for (let i = 0; i < 60; i += 1) {
    add(`rb${i}`, "RB", 9000 - i * 140, { rushYd: 1000 - i * 14, rushTd: 9 - i * 0.14, rec: 30 - i * 0.3, recYd: 220 - i * 3 });
    add(`wr${i}`, "WR", 8900 - i * 140, { rec: 85 - i * 1.1, recYd: 1100 - i * 15, recTd: 7 - i * 0.1 });
  }
  for (let i = 0; i < 32; i += 1) {
    add(`qb${i}`, "QB", 6000 - i * 170, { passYd: 2900 - i * 45, passTd: 22 - i * 0.5, passInt: 6 });
    add(`te${i}`, "TE", 5000 - i * 150, { rec: 62 - i * 1.7, recYd: 680 - i * 19, recTd: 5 - i * 0.13 });
  }
  players.push({ canonicalPlayerId: "unpriced", playerName: "No Value", position: "WR", team: null, baselineValue: 0 });
  return { players, stats };
}
const value = (board: { players: Array<{ id: string; value: number }> }, id: string) => board.players.find((p) => p.id === id)!.value;

test("settings are clamped and default to a 12-team PPR league", () => {
  assert.deepEqual(parseCalculatorSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(parseCalculatorSettings({ scoring: "nope", teams: "99", qb: -3, superflex: "true", tePremium: "0.5", bench: "x" }),
    { ...DEFAULT_SETTINGS, teams: 20, qb: 0, superflex: true, tePremium: 0.5 });
});

test("the board follows the league setup the user picks", () => {
  const base = buildBoard({ ...market(), settings: DEFAULT_SETTINGS });
  assert.equal(base.players.length, 184);
  assert.equal(value(base, "wr0"), 8900);
  assert.ok(base.freeAgentValue > 0 && base.freeAgentValue < 2000);
  const standard = buildBoard({ ...market(), settings: { ...DEFAULT_SETTINGS, scoring: "STANDARD" } });
  const superflex = buildBoard({ ...market(), settings: { ...DEFAULT_SETTINGS, superflex: true } });
  const tep = buildBoard({ ...market(), settings: { ...DEFAULT_SETTINGS, tePremium: 0.5 } });
  assert.ok(value(standard, "rb0") / value(base, "rb0") > value(standard, "wr0") / value(base, "wr0"));
  assert.ok(value(superflex, "qb10") > value(base, "qb10"));
  assert.ok(value(tep, "te0") > value(base, "te0"));
  assert.equal(value(tep, "wr0"), value(base, "wr0"));
});

test("a trade is judged on value above a free agent, so two-for-one deals are not just added up", () => {
  const board = buildBoard({ ...market(), settings: DEFAULT_SETTINGS });
  const even = evaluateOnBoard(board, ["rb5"], ["rb5"]);
  assert.equal(even.b.playerIds.length, 0, "a player cannot be on both sides");
  const result = evaluateOnBoard(board, ["rb0"], ["rb30", "wr31", "ghost"]);
  assert.deepEqual(result.b.playerIds, ["rb30", "wr31"]);
  assert.equal(result.a.value, 9000);
  assert.ok(result.b.value > result.a.value, "the two players add up to more");
  assert.ok(result.b.aboveFreeAgent < result.b.value);
  assert.equal(result.verdict, "FAVORS_A", "but the side getting the star wins");
  assert.equal(evaluateOnBoard(board, ["rb10"], ["wr10"]).verdict, "EVEN");
});

test("my rankings: a player takes the value of the same positional rank on the market", () => {
  const board = buildBoard({ ...market(), settings: DEFAULT_SETTINGS });
  // The user has rb5 as their RB1, rb0 as their RB2, and te3 as their TE1.
  const mine = buildBoard({ ...market(), settings: DEFAULT_SETTINGS, rankedIds: ["rb5", "te3", "rb0", "not-on-board"] });
  assert.equal(value(mine, "rb5"), value(board, "rb0"));
  assert.equal(value(mine, "rb0"), value(board, "rb1"));
  assert.equal(value(mine, "te3"), value(board, "te0"), "a tight end is priced against tight ends, not the whole board");
  assert.equal(value(mine, "wr7"), value(board, "wr7"), "unranked players keep their value");
  assert.equal(evaluateOnBoard(mine, ["rb5"], ["rb0"]).verdict, "EVEN");
  assert.equal(evaluateOnBoard(board, ["rb5"], ["rb0"]).verdict, "FAVORS_B");
  const out = applyUserRanking(new Map([["a", 10], ["b", 30], ["c", 99]]), ["a", "c"], new Map([["a", "RB"], ["b", "RB"]]));
  assert.deepEqual([...out], [["a", 30], ["b", 30], ["c", 99]]);
});
