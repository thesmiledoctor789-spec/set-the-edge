import assert from "node:assert/strict";
import test from "node:test";
import {
  BASELINE_SHAPE, SCORING_PRESETS, adjustmentFactor, evaluateTrade, freeAgentValue, gradeCompletedTrade,
  leagueReplacementPpg, pointsPerGame, replacementLevels, rulesFromLeagueSettings, valuePlayers, valuesFromRanking,
  type PlayerInput, type Position, type StatLine, type WeekLineup,
} from "../src/lib/valuation/engine";

const G = 14;
/** A believable league-wide pool: production falls off with rank at every position. */
function pool(): PlayerInput[] {
  const out: PlayerInput[] = [];
  const add = (position: Position, n: number, line: (i: number) => StatLine, value: (i: number) => number) => {
    for (let i = 0; i < n; i += 1) out.push({ id: `${position}${i + 1}`, position, marketValue: value(i), stats: line(i) });
  };
  add("QB", 32, (i) => ({ games: G, passYd: 4300 - i * 70, passTd: 32 - i * 0.7, passInt: 10, rushYd: 350 - i * 8, rushTd: 4 - i * 0.1 }), (i) => 6000 - i * 150);
  add("RB", 70, (i) => ({ games: G, rushYd: 1300 - i * 17, rushTd: 11 - i * 0.14, rec: 45 - i * 0.5, recYd: 350 - i * 4, recTd: 2 }), (i) => 9000 - i * 120);
  add("WR", 90, (i) => ({ games: G, rec: 105 - i * 1.0, recYd: 1400 - i * 14, recTd: 9 - i * 0.09 }), (i) => 9000 - i * 95);
  add("TE", 32, (i) => ({ games: G, rec: 85 - i * 2.4, recYd: 950 - i * 27, recTd: 7 - i * 0.2 }), (i) => 6500 - i * 190);
  return out;
}
const league = (rules = SCORING_PRESETS.PPR as typeof SCORING_PRESETS.PPR, shape = BASELINE_SHAPE) => ({ rules, shape });
const byId = (players: ReturnType<typeof valuePlayers>["players"]) => new Map(players.map((p) => [p.id, p]));

test("scoring: receptions are worth what the league says, TE premium only for TEs", () => {
  const line: StatLine = { games: 10, rec: 50, recYd: 600, recTd: 5 };
  assert.equal(pointsPerGame(line, "WR", SCORING_PRESETS.PPR), 14);
  assert.equal(pointsPerGame(line, "WR", SCORING_PRESETS.HALF_PPR), 11.5);
  assert.equal(pointsPerGame(line, "WR", SCORING_PRESETS.STANDARD), 9);
  const tep = rulesFromLeagueSettings({ rec: 1, bonus_rec_te: 0.5, pass_td: 6 });
  assert.equal(tep.passTd, 6);
  assert.equal(pointsPerGame(line, "TE", tep), 16.5);
  assert.equal(pointsPerGame(line, "WR", tep), 14);
  assert.equal(pointsPerGame({ games: 0 }, "WR", tep), null);
  assert.equal(pointsPerGame(null, "WR", tep), null);
});

test("replacement comes from the league's shape: more teams or more flex digs deeper", () => {
  const players = pool().map((p) => ({ position: p.position, ppg: pointsPerGame(p.stats, p.position, SCORING_PRESETS.PPR) as number }));
  const twelve = replacementLevels(players, BASELINE_SHAPE);
  assert.equal(twelve.starters.QB, 12);
  assert.equal(twelve.starters.RB + twelve.starters.WR + twelve.starters.TE, 12 * (2 + 2 + 1 + 1));
  const fourteen = replacementLevels(players, { ...BASELINE_SHAPE, teams: 14 });
  for (const pos of ["QB", "RB", "WR", "TE"] as const) assert.ok(fourteen.ppg[pos] < twelve.ppg[pos], pos);
  const superflex = replacementLevels(players, { ...BASELINE_SHAPE, superflex: 1 });
  assert.ok(superflex.starters.QB > 12, "superflex spots go to quarterbacks when they outscore the rest");
  assert.ok(superflex.ppg.QB < twelve.ppg.QB);
});

test("same league as the baseline leaves every value untouched", () => {
  const { players } = valuePlayers(pool(), league());
  for (const p of players) assert.ok(Math.abs(p.factor - 1) < 1e-9, p.id);
});

test("standard scoring: catch-heavy receivers lose value, and no position is moved as a block", () => {
  const ppr = byId(valuePlayers(pool(), league(SCORING_PRESETS.PPR)).players);
  const std = byId(valuePlayers(pool(), league(SCORING_PRESETS.STANDARD)).players);
  assert.ok(std.get("WR1")!.value < ppr.get("WR1")!.value);
  assert.ok(std.get("WR1")!.factor < std.get("RB1")!.factor, "the receiver loses more than the back who catches fewer passes");
  const half = byId(valuePlayers(pool(), league(SCORING_PRESETS.HALF_PPR)).players);
  assert.ok(half.get("WR1")!.value < ppr.get("WR1")!.value && half.get("WR1")!.value > std.get("WR1")!.value, "half PPR sits between");
  const factors = [...std.values()].filter((p) => p.position === "WR").map((p) => p.factor);
  assert.ok(Math.max(...factors) - Math.min(...factors) > 0.02, "receivers move by different amounts, not one flat step");
});

test("TE premium: the elite TE gains, the replacement-level TE does not", () => {
  const tep = byId(valuePlayers(pool(), league(rulesFromLeagueSettings({ rec: 1, bonus_rec_te: 0.5 }) as never)).players);
  assert.ok(tep.get("TE1")!.factor > 1.03, `TE1 factor ${tep.get("TE1")!.factor}`);
  assert.ok(tep.get("TE1")!.factor > tep.get("TE8")!.factor);
  const fringe = tep.get("TE20")!;
  assert.ok(Math.abs(fringe.factor - 1) < 0.02, `a TE below replacement stays put (${fringe.factor})`);
  assert.ok(Math.abs(tep.get("WR1")!.factor - 1) < 0.08, "non-TEs barely move");
});

test("superflex: starting-caliber QBs gain because replacement QB falls; bounds hold", () => {
  const one = byId(valuePlayers(pool(), league()).players);
  const sf = byId(valuePlayers(pool(), league(SCORING_PRESETS.PPR, { ...BASELINE_SHAPE, superflex: 1 })).players);
  assert.ok(sf.get("QB5")!.value > one.get("QB5")!.value * 1.2);
  assert.ok(sf.get("QB20")!.value > one.get("QB20")!.value, "a QB who now starts somewhere gains too");
  assert.equal(adjustmentFactor(100, 0), 1.75);
  assert.equal(adjustmentFactor(0, 100), 0.5);
  assert.equal(adjustmentFactor(-5, -5), 1);
});

test("a player with no stat line keeps his market value and is marked", () => {
  const players = [...pool(), { id: "ROOKIE", position: "WR" as const, marketValue: 4000, stats: null }];
  const rookie = byId(valuePlayers(players, league(SCORING_PRESETS.STANDARD)).players).get("ROOKIE")!;
  assert.equal(rookie.value, 4000);
  assert.equal(rookie.adjusted, false);
});

test("trade: two decent players do not equal one star once a free-agent pickup is counted", () => {
  const values = new Map([["STAR", 9000], ["GOOD1", 4600], ["GOOD2", 4600], ["DEPTH", 2100]]);
  const even = evaluateTrade(["STAR"], ["GOOD1", "GOOD2"], (id) => values.get(id), 0);
  assert.equal(even.verdict, "EVEN");
  const real = evaluateTrade(["STAR"], ["GOOD1", "GOOD2"], (id) => values.get(id), 2000);
  assert.equal(real.verdict, "FAVORS_A");
  assert.equal(real.a.aboveFreeAgent, 7000);
  assert.equal(real.b.aboveFreeAgent, 5200);
  assert.equal(evaluateTrade(["GOOD1"], ["GOOD2"], (id) => values.get(id), 2000).verdict, "EVEN");
  assert.equal(evaluateTrade(["DEPTH"], [], (id) => values.get(id), 2000).a.aboveFreeAgent, 100);
  const shape = { ...BASELINE_SHAPE, teams: 2, qb: 1, rb: 0, wr: 0, te: 0, flex: 0, superflex: 0, bench: 0 };
  assert.equal(freeAgentValue([50, 90, 70, 10], shape), 50, "third-best is the first one nobody rosters in a 2-team, 1-spot league");
});

test("user rankings: the Nth player on their board takes the market's Nth value", () => {
  const mine = valuesFromRanking(["b", "a", "c"], [100, 80, 60]);
  assert.deepEqual([mine.get("b"), mine.get("a"), mine.get("c")], [100, 80, 60]);
});

// --- completed trades -------------------------------------------------------
const positions: Record<string, Position> = {};
function season(): WeekLineup[] {
  const weeks: WeekLineup[] = [];
  for (let week = 1; week <= 10; week += 1) {
    const teams = [];
    for (let t = 0; t < 4; t += 1) {
      const points: Record<string, number> = {};
      const starters: string[] = [];
      const put = (id: string, pos: Position, pts: number, start: boolean) => { positions[id] = pos; points[id] = pts; if (start) starters.push(id); };
      put(`T${t}QB1`, "QB", 22 - t, true); put(`T${t}QB2`, "QB", 16 - t * 0.5, false);
      put(`T${t}RB1`, "RB", 16 - t, true); put(`T${t}RB2`, "RB", 9, false);
      put(`T${t}WR1`, "WR", 15 - t, true); put(`T${t}WR2`, "WR", 8, false);
      teams.push({ teamId: `T${t}`, points, starters });
    }
    weeks.push({ week, teams });
  }
  return weeks;
}
const shape = { teams: 4, qb: 1, rb: 1, wr: 1, te: 0, flex: 0, superflex: 0, bench: 3 };

test("replacement from league results is the best player who would not start", () => {
  const repl = leagueReplacementPpg(season(), (id) => positions[id] ?? null, shape);
  assert.equal(repl.QB, 16);
  assert.equal(repl.RB, 9);
  assert.equal(repl.WR, 8);
});

test("completed trade: only started weeks count, each against its own position's replacement", () => {
  const weeks = season();
  // From week 6, T0 holds X (a 24-point QB, started) and T1 holds Y (a 19-point WR, started weeks 6-8, benched 9-10).
  positions.X = "QB"; positions.Y = "WR";
  for (const w of weeks.filter((w) => w.week >= 6)) {
    const t0 = w.teams[0] as { points: Record<string, number>; starters: string[] };
    const t1 = w.teams[1] as { points: Record<string, number>; starters: string[] };
    t0.points.X = 24; t0.starters.push("X");
    t1.points.Y = 19; if (w.week <= 8) t1.starters.push("Y");
  }
  const grade = gradeCompletedTrade({ fromWeek: 6, a: { teamId: "T0", received: ["X"] }, b: { teamId: "T1", received: ["Y"] }, positionOf: (id) => positions[id] ?? null, weeks, shape });
  assert.equal(grade.weeksCounted, 5);
  const [x] = grade.a.players; const [y] = grade.b.players;
  assert.deepEqual([x.weeksStarted, x.startedPoints], [5, 120]);
  assert.deepEqual([y.weeksRostered, y.weeksStarted, y.startedPoints], [5, 3, 57]);
  // Raw points say the QB side won by 63. Over replacement it is close: a 24-point QB beats a
  // replacement QB by far less than a 19-point WR beats a replacement WR.
  assert.ok(Math.abs(x.overReplacement - (120 - 5 * grade.replacementPpg.QB)) < 1e-9);
  assert.ok(Math.abs(y.overReplacement - (57 - 3 * grade.replacementPpg.WR)) < 1e-9);
  assert.equal(x.startedPoints - y.startedPoints, 63);
  assert.ok(Math.abs(grade.margin) < 10, `margin over replacement is ${grade.margin}`);
  assert.equal(grade.verdict, "EVEN");
});

test("completed trade with no games since is too early to call; unknown players do not crash it", () => {
  const grade = gradeCompletedTrade({ fromWeek: 11, a: { teamId: "T0", received: ["GHOST"] }, b: { teamId: "T1", received: [] }, positionOf: () => null, weeks: season(), shape });
  assert.equal(grade.verdict, "TOO_EARLY");
  assert.equal(grade.a.players[0].weeksRostered, 0);
});
