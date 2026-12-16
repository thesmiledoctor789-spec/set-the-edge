import assert from "node:assert/strict";
import test from "node:test";
import { gameId, parseScoreboard, scoreboardUrl, seasonForDate } from "../src/lib/sharedNfl/espnSchedule";
import { canonicalTeam, NFL_TEAMS } from "../src/lib/sharedNfl/teams";

const event = (over: Record<string, unknown> = {}) => ({
  id: "401",
  date: "2026-12-18T01:15Z",
  season: { year: 2026, type: 2 },
  week: { number: 15 },
  competitions: [{
    date: "2026-12-18T01:15Z",
    status: { type: { completed: true, state: "post", name: "STATUS_FINAL" } },
    competitors: [
      { homeAway: "home", score: "24", team: { abbreviation: "LAC" } },
      { homeAway: "away", score: "17", team: { abbreviation: "SF" } },
    ],
  }],
  ...over,
});

test("team codes: 32 teams, provider spellings fold to one code", () => {
  assert.equal(NFL_TEAMS.length, 32);
  assert.equal(canonicalTeam("WAS"), "WSH");
  assert.equal(canonicalTeam("jac"), "JAX");
  assert.equal(canonicalTeam("LA"), "LAR");
  assert.equal(canonicalTeam("KC"), "KC");
  assert.equal(canonicalTeam("AFC"), null);
  assert.equal(canonicalTeam(undefined), null);
});

test("a final game becomes one row with scores and a stable id", () => {
  const [row, ...rest] = parseScoreboard({ events: [event()] }, 2026, "regular", 15);
  assert.equal(rest.length, 0);
  assert.equal(row.id, "2026-regular-15-SF@LAC");
  assert.equal(row.id, gameId(2026, "regular", 15, "SF", "LAC"));
  assert.equal(row.status, "final");
  assert.equal(row.homeScore, 24);
  assert.equal(row.awayScore, 17);
  assert.equal(row.kickoff?.toISOString(), "2026-12-18T01:15:00.000Z");
  assert.equal(row.providerEventId, "401");
});

test("scheduled, live, postponed and canceled games are not finals", () => {
  const status = (type: Record<string, unknown>) =>
    parseScoreboard({ events: [event({ competitions: [{ ...event().competitions[0], status: { type } }] })] }, 2026, "regular", 15)[0];
  const scheduled = status({ completed: false, state: "pre", name: "STATUS_SCHEDULED" });
  assert.equal(scheduled.status, "scheduled");
  assert.equal(scheduled.homeScore, null);
  assert.equal(status({ completed: false, state: "in", name: "STATUS_IN_PROGRESS" }).status, "in_progress");
  assert.equal(status({ completed: false, state: "in", name: "STATUS_IN_PROGRESS" }).homeScore, 24);
  assert.equal(status({ completed: false, state: "post", name: "STATUS_POSTPONED" }).status, "postponed");
  assert.equal(status({ completed: true, state: "post", name: "STATUS_CANCELED" }).status, "canceled");
});

test("events from another season, type or week, or without two NFL teams, are dropped", () => {
  const rows = parseScoreboard({
    events: [
      event({ season: { year: 2025, type: 2 } }),
      event({ season: { year: 2026, type: 3 } }),
      event({ week: { number: 14 } }),
      event({ competitions: [{ ...event().competitions[0], competitors: [{ homeAway: "home", team: { abbreviation: "AFC" } }, { homeAway: "away", team: { abbreviation: "NFC" } }] }] }),
      event({ id: "402", competitions: [{ ...event().competitions[0], competitors: [{ homeAway: "home", score: "10", team: { abbreviation: "WAS" } }, { homeAway: "away", score: "10", team: { abbreviation: "JAC" } }] }] }),
    ],
  }, 2026, "regular", 15);
  assert.deepEqual(rows.map((r) => r.id), ["2026-regular-15-JAX@WSH"]);
});

test("a payload without an events list is an error, not an empty week", () => {
  assert.throws(() => parseScoreboard({}, 2026, "regular", 15));
  assert.throws(() => parseScoreboard(null, 2026, "regular", 15));
});

test("season rolls over in March; scoreboard URL carries season type and week", () => {
  assert.equal(seasonForDate(new Date("2026-12-16T00:00:00Z")), 2026);
  assert.equal(seasonForDate(new Date("2027-02-10T00:00:00Z")), 2026);
  assert.equal(seasonForDate(new Date("2027-03-01T00:00:00Z")), 2027);
  assert.match(scoreboardUrl(2026, "post", 5), /dates=2026&seasontype=3&week=5/);
});
