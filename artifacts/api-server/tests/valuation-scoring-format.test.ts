import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgres://unused:unused@localhost:5432/unused";
const { applyScoringFormat } = await import("../src/lib/valuation/rankingAdjust");
const { parseStatsPage, fetchSeasonStats, matchStatLines, nameKey, refreshSeasonStats, statsRefreshState } = await import("../src/lib/sharedNfl/playerStats");

const names = {
  general: ["gamesPlayed", "fumblesForced", "fumblesRecovered", "fumblesTouchdowns"],
  passing: ["completions", "passingAttempts", "completionPct", "passingYards", "yardsPerPassAttempt", "passingYardsPerGame", "longPassing", "passingTouchdowns", "interceptions"],
  rushing: ["rushingAttempts", "rushingYards", "yardsPerRushAttempt", "longRushing", "rushingBigPlays", "rushingTouchdowns", "rushingYardsPerGame", "rushingFumbles", "rushingFumblesLost"],
  receiving: ["receptions", "receivingTargets", "receivingYards", "yardsPerReception", "receivingTouchdowns", "longReception", "receivingBigPlays", "receivingYardsPerGame", "receivingFumbles", "receivingFumblesLost"],
};
const athlete = (id: string, displayName: string, position: string, values: Record<string, Array<number | null>>) => ({
  athlete: { id, displayName, position: { abbreviation: position }, teamShortName: "DAL" },
  categories: Object.entries(values).map(([name, v]) => ({ name, values: v })),
});
const page = (athletes: unknown[], pages = 1) => ({ pagination: { pages }, athletes, categories: Object.entries(names).map(([name, n]) => ({ name, names: n })) });

test("the statistics feed is read by column name", () => {
  const { players, pages } = parseStatsPage(page([
    athlete("1", "CeeDee Lamb", "WR", { general: [13, null, null, 0], rushing: [2, -6, -3, 0, 0, 0, -0.5, 1, 1], receiving: [100, 154, 1341, 13.4, 10, 67, 22, 103.2, 1, 1] }),
    athlete("2", "Some Kicker", "PK", { general: [13, null, null, 0] }),
    athlete("3", "Did Not Play", "RB", { general: [0, null, null, 0] }),
  ], 3));
  assert.equal(pages, 3);
  assert.equal(players.length, 1);
  assert.deepEqual(players[0].stats, { games: 13, passYd: 0, passTd: 0, passInt: 0, rushYd: -6, rushTd: 0, rec: 100, recYd: 1341, recTd: 10, fumLost: 2 });
});

test("the three stat categories are merged into one line per player", async () => {
  const calls: string[] = [];
  const players = await fetchSeasonStats(2026, async (url) => {
    calls.push(url);
    const category = new URL(url).searchParams.get("category");
    if (category === "offense:passing") return page([athlete("9", "Jordan Love", "QB", { general: [10, null, null, 0], passing: [232, 368, 63, 2838, 7.7, 283.8, 81, 20, 7] })]);
    return page([athlete("1", "CeeDee Lamb", "WR", { general: [13, null, null, 0], receiving: [100, 154, 1341, 13.4, 10] }), athlete("9", "Jordan Love", "QB", { general: [10, null, null, 0] })]);
  });
  assert.equal(calls.length, 3);
  assert.deepEqual(players.map((p) => p.athleteId).sort(), ["1", "9"]);
  assert.equal(players.find((p) => p.athleteId === "9")!.stats.passYd, 2838);
});

test("players are matched by name and position, and never guessed", () => {
  assert.equal(nameKey("Amon-Ra St. Brown"), nameKey("Amon Ra St Brown"));
  assert.equal(nameKey("Marvin Harrison Jr."), "marvin harrison");
  const line = (games: number) => ({ games, rec: 50 });
  const matched = matchStatLines(
    [{ id: "a", name: "Marvin Harrison Jr.", position: "WR" }, { id: "b", name: "Josh Allen", position: "QB" }, { id: "c", name: "Josh Allen", position: "QB" }, { id: "d", name: "New Guy", position: "RB" }, { id: "e", name: "Mike Williams", position: "WR" }],
    [{ athleteId: "1", displayName: "Marvin Harrison", position: "WR", team: null, stats: line(12) }, { athleteId: "2", displayName: "Josh Allen", position: "QB", team: null, stats: line(13) }, { athleteId: "3", displayName: "New Guy", position: "RB", team: null, stats: line(2) },
     { athleteId: "4", displayName: "Mike Williams", position: "WR", team: null, stats: line(10) }, { athleteId: "5", displayName: "Mike Williams", position: "WR", team: null, stats: line(9) }],
  );
  assert.deepEqual([...matched.keys()], ["a"]);
});

// A small league-shaped board: enough players at each spot for replacement levels to mean something.
function board(scoringFormat: "PPR" | "HALF_PPR" | "STANDARD") {
  const players: Array<{ rank: number; canonicalPlayerId: string; position: string; marketValue: number | null; baselineValue: number }> = [];
  const lines = new Map<string, { games: number; rushYd?: number; rushTd?: number; rec?: number; recYd?: number; recTd?: number; passYd?: number; passTd?: number }>();
  const add = (id: string, position: string, value: number, line: Record<string, number> | null) => {
    players.push({ rank: 0, canonicalPlayerId: id, position, marketValue: value, baselineValue: value });
    if (line) lines.set(id, { games: 10, ...line });
  };
  for (let i = 0; i < 40; i += 1) {
    add(`rb${i}`, "RB", 9000 - i * 200, { rushYd: 1000 - i * 20, rushTd: 9 - i * 0.2, rec: 20, recYd: 150 });
    add(`wr${i}`, "WR", 8900 - i * 200, { rec: 85 - i * 1.5, recYd: 1100 - i * 22, recTd: 7 - i * 0.15 });
  }
  for (let i = 0; i < 20; i += 1) {
    add(`qb${i}`, "QB", 6000 - i * 250, { passYd: 2800 - i * 60, passTd: 20 - i * 0.6 });
    add(`te${i}`, "TE", 5000 - i * 230, { rec: 60 - i * 2, recYd: 650 - i * 25, recTd: 5 - i * 0.2 });
  }
  add("catcher", "RB", 6000, { rushYd: 500, rushTd: 3, rec: 70, recYd: 550, recTd: 2 });
  add("grinder", "RB", 6000, { rushYd: 1000, rushTd: 8, rec: 8, recYd: 50 });
  add("rookie", "WR", 3000, null);
  players.sort((a, b) => b.baselineValue - a.baselineValue).forEach((p, i) => { p.rank = i + 1; });
  return { board: { status: "READY", scoringFormat, players, warnings: ["Seed-only baseline: all ranking modes and scoring formats use the same Stats Guy non_sf_redraft values. No weekly/ROS methodology or scoring adjustments are applied.", "other"] }, lines };
}
const valueOf = (b: { players: Array<{ canonicalPlayerId: string; baselineValue: number }> }, id: string) => b.players.find((p) => p.canonicalPlayerId === id)!.baselineValue;

test("PPR is the market board untouched", () => {
  const { board: b, lines } = board("PPR");
  const out = applyScoringFormat(b, lines, 2026);
  assert.deepEqual(out.players, b.players);
  assert.equal(out.warnings.length, 2);
  assert.ok(!out.warnings.some((w) => w.startsWith("Seed-only")));
});

test("standard and half-PPR move players by replacement value, half as far for half", () => {
  const ppr = board("PPR").board;
  const half = applyScoringFormat(board("HALF_PPR").board, board("HALF_PPR").lines, 2026);
  const std = applyScoringFormat(board("STANDARD").board, board("STANDARD").lines, 2026);
  // Equal in PPR; without catches the pass-catching back falls and the grinder rises.
  assert.equal(valueOf(ppr, "catcher"), valueOf(ppr, "grinder"));
  assert.ok(valueOf(std, "grinder") > valueOf(ppr, "grinder"));
  assert.ok(valueOf(std, "catcher") < valueOf(ppr, "catcher"));
  assert.ok(valueOf(half, "catcher") < valueOf(ppr, "catcher") && valueOf(half, "catcher") > valueOf(std, "catcher"));
  // Quarterbacks catch no passes: their points and their replacement both stay put.
  assert.equal(valueOf(std, "qb0"), valueOf(ppr, "qb0"));
  // No stat line: moves with the typical receiver, not left behind at the PPR price.
  assert.ok(valueOf(std, "rookie") !== 3000);
  assert.deepEqual(std.players.map((p) => p.rank), std.players.map((_, i) => i + 1));
  assert.ok(std.players.every((p, i) => i === 0 || std.players[i - 1].baselineValue >= p.baselineValue));
  assert.match(std.warnings[0], /re-scored for standard/);
});

test("without stat lines the board is left alone and says so", () => {
  const { board: b } = board("STANDARD");
  const out = applyScoringFormat(b, new Map(), null);
  assert.deepEqual(out.players, b.players);
  assert.match(out.warnings[0], /not available yet/);
});

test("a pull reports how it went, and a failed request keeps what was already read", async () => {
  const one = athlete("9", "Jordan Love", "QB", { general: [10, null, null, 0], passing: [232, 368, 63, 2838, 7.7, 283.8, 81, 20, 7] });
  const sizes: string[] = [];
  const count = await refreshSeasonStats(2026, async (url) => {
    const params = new URL(url).searchParams;
    sizes.push(params.get("limit")!);
    if (params.get("category") === "offense:rushing") throw new Error("ESPN statistics responded 503");
    return page([one]);
  });
  assert.equal(count, 1);
  assert.deepEqual(sizes, ["50", "50"]);
  const state = statsRefreshState()!;
  assert.deepEqual([state.ok, state.running, state.players, state.error], [false, false, 1, "ESPN statistics responded 503"]);
  await refreshSeasonStats(2026, async () => page([one]));
  assert.deepEqual([statsRefreshState()!.ok, statsRefreshState()!.error], [true, null]);
});
