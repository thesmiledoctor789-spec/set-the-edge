import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgres://unused:unused@localhost:5432/unused";
const { adjustLeagueValues, leagueRules, leagueShape, marketBaseline } = await import("../src/lib/valuation/leagueValues");
const { BASELINE_SHAPE, SCORING_PRESETS } = await import("../src/lib/valuation/engine");

const settings = { scoringFormat: "PPR", pprValue: 1, teamCount: 12, qbSlots: 1, rbSlots: 2, wrSlots: 2, teSlots: 1, flexSlots: 1, superflex: false, benchSpots: 6, values: {} };

function market() {
  const marketValues = new Map<string, number>(); const positions = new Map<string, string>(); const statLines = new Map<string, Record<string, number>>();
  const add = (id: string, position: string, value: number, line: Record<string, number> | null) => { marketValues.set(id, value); positions.set(id, position); if (line) statLines.set(id, { games: 10, ...line }); };
  for (let i = 0; i < 60; i += 1) {
    add(`rb${i}`, "RB", 9000 - i * 140, { rushYd: 1000 - i * 14, rushTd: 9 - i * 0.14, rec: 30 - i * 0.3, recYd: 220 - i * 3 });
    add(`wr${i}`, "WR", 8900 - i * 140, { rec: 85 - i * 1.1, recYd: 1100 - i * 15, recTd: 7 - i * 0.1 });
  }
  for (let i = 0; i < 32; i += 1) {
    add(`qb${i}`, "QB", 6000 - i * 170, { passYd: 2900 - i * 45, passTd: 22 - i * 0.5, passInt: 6, rushYd: 200 - i * 5 });
    add(`te${i}`, "TE", 5000 - i * 150, { rec: 62 - i * 1.7, recYd: 680 - i * 19, recTd: 5 - i * 0.13 });
  }
  add("k1", "K", 500, null);
  add("rookie-te", "TE", 2000, null);
  return { marketValues, positions, statLines };
}
const run = (league: { shape: typeof BASELINE_SHAPE; rules: (typeof SCORING_PRESETS)[keyof typeof SCORING_PRESETS] | ReturnType<typeof leagueRules> }, format = "non_sf_redraft") =>
  adjustLeagueValues({ ...market(), league, baseline: marketBaseline(format) });

test("league rules and shape come from the saved settings", () => {
  assert.equal(leagueRules({ ...settings, pprValue: 0.5 }).rec, 0.5);
  assert.equal(leagueRules({ ...settings, scoringFormat: "STANDARD", pprValue: null }).rec, 0);
  const custom = leagueRules({ ...settings, values: { scoringSettings: { rec: 1, bonus_rec_te: 0.5, pass_td: 6 } } });
  assert.deepEqual([custom.recBonus.TE, custom.passTd, custom.rushTd], [0.5, 6, 6]);
  assert.deepEqual(leagueShape({ ...settings, superflex: true, teamCount: 10 }), { ...BASELINE_SHAPE, teams: 10, superflex: 1 });
  assert.equal(marketBaseline("sf_redraft").shape.superflex, 1);
  assert.equal(marketBaseline("non_sf_redraft").shape.superflex, 0);
});

test("a league that matches the market's assumptions changes nothing", () => {
  const { marketValues } = market();
  const out = run({ shape: BASELINE_SHAPE, rules: SCORING_PRESETS.PPR });
  assert.deepEqual([...out.values], [...marketValues]);
  assert.equal(out.adjusted, 184);
});

test("TE premium is earned through catches over replacement, not handed to the position", () => {
  const { marketValues } = market();
  const out = run({ shape: BASELINE_SHAPE, rules: leagueRules({ ...settings, values: { scoringSettings: { bonus_rec_te: 0.5 } } }) });
  const gain = (id: string) => out.values.get(id)! / marketValues.get(id)!;
  assert.ok(gain("te0") > 1.05, `top TE gains ${gain("te0")}`);
  assert.ok(gain("te0") > gain("te8"));
  // A tight end at replacement level gains next to nothing: everyone he competes with got the same bonus.
  assert.ok(Math.abs(gain("te12") - 1) < 0.03, `replacement TE ${gain("te12")}`);
  // Other positions are untouched, and so is a position the engine does not price.
  assert.equal(out.values.get("wr0"), marketValues.get("wr0"));
  assert.equal(out.values.get("k1"), 500);
  // No stat line: moves with the typical tight end.
  assert.ok(out.values.get("rookie-te")! >= 2000);
});

test("superflex raises quarterbacks because replacement quarterbacks get worse", () => {
  const { marketValues } = market();
  const out = run({ shape: { ...BASELINE_SHAPE, superflex: 1 }, rules: SCORING_PRESETS.PPR });
  assert.ok(out.values.get("qb10")! > marketValues.get("qb10")!);
  // Already priced for superflex when the market list is the superflex one.
  const sf = run({ shape: { ...BASELINE_SHAPE, superflex: 1 }, rules: SCORING_PRESETS.PPR }, "sf_redraft");
  assert.equal(sf.values.get("qb10"), marketValues.get("qb10"));
});

test("league size and lineup move values through the replacement line", () => {
  const { marketValues } = market();
  const small = run({ shape: { ...BASELINE_SHAPE, teams: 8 }, rules: SCORING_PRESETS.PPR });
  const deep = run({ shape: { ...BASELINE_SHAPE, teams: 14, wr: 3 }, rules: SCORING_PRESETS.PPR });
  // Fewer teams: better players are free, so a mid starter is worth less. More teams and a third WR: worth more.
  assert.ok(small.values.get("wr20")! < marketValues.get("wr20")!);
  assert.ok(deep.values.get("wr20")! > marketValues.get("wr20")!);
});
