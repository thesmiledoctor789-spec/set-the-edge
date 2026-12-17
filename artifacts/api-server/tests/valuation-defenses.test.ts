import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgres://unused:unused@localhost:5432/unused";
const { defenseOutlook, parseDefenseWeek, loadDefenseScores } = await import("../src/lib/sharedNfl/defenses");

const games = [
  { week: 1, homeTeam: "CHI", awayTeam: "GB" }, { week: 1, homeTeam: "DAL", awayTeam: "PHI" },
  { week: 2, homeTeam: "GB", awayTeam: "DAL" }, { week: 2, homeTeam: "PHI", awayTeam: "CHI" },
  { week: 3, homeTeam: "CHI", awayTeam: "DAL", kickoff: "2026-09-27T17:00:00.000Z" }, { week: 3, homeTeam: "GB", awayTeam: "PHI" },
];
const scores = [
  { week: 1, team: "CHI", points: 12 }, { week: 1, team: "GB", points: 4 }, { week: 1, team: "DAL", points: 6 }, { week: 1, team: "PHI", points: 10 },
  { week: 2, team: "GB", points: 8 }, { week: 2, team: "DAL", points: 2 }, { week: 2, team: "PHI", points: 14 }, { week: 2, team: "CHI", points: 6 },
  { week: 3, team: "CHI", points: 99 },
];

test("a defense is projected at the average of its own scoring and what the opponent allows", () => {
  const outlook = defenseOutlook(scores, games, 3);
  const chi = outlook.find((d) => d.team === "CHI")!;
  // CHI scores 9 a game. DAL's offense has allowed 10 (PHI) and 8 (GB): 9 a game. Week 3 itself is ignored.
  assert.deepEqual([chi.opponent, chi.home, chi.games, chi.pointsPerGame, chi.opponentAllows, chi.projected, chi.kickoff], ["DAL", true, 2, 9, 9, 9, "2026-09-27T17:00:00.000Z"]);
  const phi = outlook.find((d) => d.team === "PHI")!;
  // PHI scores 12 a game; GB's offense has allowed 12 and 2: 7 a game.
  assert.deepEqual([phi.opponent, phi.home, phi.projected], ["GB", false, 9.5]);
  assert.equal(outlook.length, 4);
  assert.ok(outlook.every((d, i) => i === 0 || outlook[i - 1].projected >= d.projected));
  assert.deepEqual(defenseOutlook(scores, games, 1), []);
});

test("defense stats are read from a list or a keyed object, with team codes normalised", () => {
  assert.deepEqual(parseDefenseWeek([{ player_id: "WAS", team: "WAS", stats: { pts_std: 7 } }, { player_id: "x", team: "ZZZ", stats: { pts_std: 1 } }, { team: "KC", stats: {} }], 4), [{ week: 4, team: "WSH", points: 7 }]);
  assert.deepEqual(parseDefenseWeek({ CHI: { pts_std: 11 }, "4034": { pts_std: 3 } }, 2), [{ week: 2, team: "CHI", points: 11 }]);
});

test("a failed week is skipped and the rest still load", async () => {
  const rows = await loadDefenseScores(1999, 2, async (url) => { if (url.includes("/1999/1?")) throw new Error("boom"); return [{ team: "CHI", stats: { pts_std: 5 } }]; });
  assert.deepEqual(rows, [{ week: 2, team: "CHI", points: 5 }]);
});
