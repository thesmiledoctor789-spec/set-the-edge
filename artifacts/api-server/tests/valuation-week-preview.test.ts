import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgres://unused:unused@localhost:5432/unused";
const { parseSimsGame, simsGameIds, parseSleeperProjections, sleeperLeaguePoints, simsLeaguePoints, loadSimsWeek } = await import("../src/lib/sharedNfl/projections");
const { buildWeekPreview, projectedStarters, projectedWinChance } = await import("../src/lib/weekPreview");
const { SCORING_PRESETS, BASELINE_SHAPE } = await import("../src/lib/valuation/engine");

const statRows = { game: { players: [
  { player_name: "Jahmyr Gibbs", team: "DET", position: "RB", stat: "rushing_yards", mean: 90 },
  { player_name: "Jahmyr Gibbs", team: "DET", position: "RB", stat: "rushing_tds", mean: 0.8 },
  { player_name: "Jahmyr Gibbs", team: "DET", position: "RB", stat: "receptions", mean: 4 },
  { player_name: "Jahmyr Gibbs", team: "DET", position: "RB", stat: "receiving_yards", mean: 30 },
  { player_name: "Some Kicker", team: "DET", position: "K", stat: "field_goals", mean: 2 },
] } };

test("a Sims game is read whether rows are per stat or one wide row per player", () => {
  const [gibbs] = parseSimsGame(statRows);
  assert.deepEqual(gibbs.stats, { games: 1, rushYd: 90, rushTd: 0.8, rec: 4, recYd: 30 });
  assert.equal(gibbs.hasTouchdowns, true);
  // 9 + 4.8 + 4 + 3 in PPR; 2 fewer in half-PPR.
  assert.equal(simsLeaguePoints(gibbs, SCORING_PRESETS.PPR), 20.8);
  assert.equal(simsLeaguePoints(gibbs, SCORING_PRESETS.HALF_PPR), 18.8);
  const [wide] = parseSimsGame({ players: [{ player_name: "Jared Goff", team: "DET", position: "QB", pass_yards_mean: 250, passing_yards_p90: 330 }] });
  assert.deepEqual([wide.stats.passYd, wide.hasTouchdowns], [250, false]);
  assert.deepEqual(simsGameIds({ games: [{ game_id: "a", season: 2026, week: 15 }, { game_id: "b", season: 2026, week: 14 }] }, 2026, 15), ["a"]);
});

test("Sims is not used for a week when it carries no touchdowns", async () => {
  const feed = (players: unknown[]) => async (url: string) => (url.endsWith("/core") ? { games: [{ game_id: "g1", season: 1990, week: 3 }] } : { game: { players } });
  assert.deepEqual(await loadSimsWeek(1990, 3, feed([{ player_name: "A B", team: "X", position: "WR", stat: "receiving_yards", mean: 50 }])), []);
  assert.equal((await loadSimsWeek(1991, 3, async (url) => (url.endsWith("/core") ? { games: [{ game_id: "g1", season: 1991, week: 3 }] } : statRows))).length, 1);
});

test("Sleeper projections are standard points plus this league's points per catch", () => {
  const [a, b] = parseSleeperProjections([{ player_id: "1", stats: { pts_std: 10, rec: 5 }, player: { position: "TE" } }, { player_id: "2", stats: { pts_ppr: 12, rec: 4 } }, { player_id: "", stats: { pts_std: 1 } }]);
  assert.deepEqual([a.ptsStd, a.rec, b.ptsStd], [10, 5, 8]);
  assert.equal(sleeperLeaguePoints(a, SCORING_PRESETS.PPR, "TE"), 15);
  assert.equal(sleeperLeaguePoints(a, { ...SCORING_PRESETS.HALF_PPR, recBonus: { TE: 0.5 } }, "TE"), 15);
  assert.equal(sleeperLeaguePoints(a, SCORING_PRESETS.STANDARD, "TE"), 10);
  assert.equal(parseSleeperProjections({ "7": { pts_std: 3 } })[0].playerId, "7");
});

test("lineups are the best projected ones and win chance follows the gap", () => {
  const roster = (prefix: string, base: number) => [
    { providerPlayerId: `${prefix}q`, displayName: "Q", position: "QB" }, { providerPlayerId: `${prefix}q2`, displayName: "Q2", position: "QB" },
    { providerPlayerId: `${prefix}r1`, displayName: "R1", position: "RB" }, { providerPlayerId: `${prefix}r2`, displayName: "R2", position: "RB" }, { providerPlayerId: `${prefix}r3`, displayName: "R3", position: "RB" },
    { providerPlayerId: `${prefix}w1`, displayName: "W1", position: "WR" }, { providerPlayerId: `${prefix}w2`, displayName: "W2", position: "WR" }, { providerPlayerId: `${prefix}t`, displayName: "T", position: "TE" },
    { providerPlayerId: `${prefix}x`, displayName: "No projection", position: "WR" },
  ].map((p) => ({ ...p, base }));
  const points = new Map<string, number>();
  for (const [prefix, base] of [["a", 16], ["b", 10]] as const) for (const p of roster(prefix, base)) if (!p.providerPlayerId.endsWith("x")) points.set(p.providerPlayerId, base - (p.providerPlayerId.endsWith("2") ? 3 : p.providerPlayerId.endsWith("3") ? 5 : 0));
  const preview = buildWeekPreview({ week: 16, source: "SLEEPER", shape: BASELINE_SHAPE, pairs: [["A", "B"]], rosters: new Map([["A", roster("a", 16)], ["B", roster("b", 10)]]), pointsOf: (p) => points.get(p.providerPlayerId) ?? null });
  const [a, b] = preview.matchups[0].teams;
  // 1 QB, 2 RB, 2 WR, 1 TE, 1 flex: the second QB sits, the third RB takes the flex.
  assert.deepEqual(a.players.filter((p) => p.starter).map((p) => p.providerPlayerId).sort(), ["aq", "ar1", "ar2", "ar3", "at", "aw1", "aw2"]);
  assert.equal(a.projected, 16 * 4 + 13 * 2 + 11);
  assert.ok(a.projected > b.projected);
  assert.ok(preview.matchups[0].winChance! > 0.8 && preview.matchups[0].winChance! < 1);
  assert.equal(preview.projections.aq, 16);
  assert.ok(Math.abs(projectedWinChance([10, 10], [10, 10])! - 0.5) < 1e-6);
  assert.equal(projectedWinChance([], [10]), null);
  assert.equal(buildWeekPreview({ week: 16, source: null, shape: BASELINE_SHAPE, pairs: [["A", "B"]], rosters: new Map(), pointsOf: () => null }).matchups[0].winChance, null);
  assert.deepEqual([...projectedStarters([{ providerPlayerId: "k", position: "K", projected: 8 }, { providerPlayerId: "d", position: "DEF", projected: 7 }], BASELINE_SHAPE)].sort(), ["d", "k"]);
});
