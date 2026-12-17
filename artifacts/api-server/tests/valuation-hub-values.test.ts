import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL ??= "postgres://unused:unused@localhost:5432/unused";
const { rankLabels, topAvailable } = await import("../src/lib/leagueHubValues");

const values = new Map([["a", 900], ["b", 800], ["c", 700], ["d", 600], ["e", 0], ["k", 500]]);
const positions = new Map([["a", "RB"], ["b", "WR"], ["c", "RB"], ["d", "RB"], ["e", "RB"]]);

test("rank labels follow value order within each position", () => {
  assert.deepEqual([...rankLabels(values, positions)], [["a", "RB1"], ["b", "WR1"], ["c", "RB2"], ["d", "RB3"]]);
});

test("top available skips rostered players and unpriced ones", () => {
  const free = topAvailable(values, positions, new Set(["a"]), 1);
  assert.deepEqual(free.get("RB"), ["c"]);
  assert.deepEqual(free.get("WR"), ["b"]);
  assert.deepEqual(free.get("QB"), []);
});

test("a league team's photo comes only from Sleeper's image host", async () => {
  const { sleeperTeamPhoto } = await import("../src/lib/leagueProviderNormalization");
  assert.equal(sleeperTeamPhoto({ avatar: "abc123def456", metadata: { avatar: "https://sleepercdn.com/uploads/9f8e7d.jpg" } }), "https://sleepercdn.com/uploads/9f8e7d.jpg");
  assert.equal(sleeperTeamPhoto({ avatar: "abc123def456", metadata: {} }), "https://sleepercdn.com/avatars/thumbs/abc123def456");
  assert.equal(sleeperTeamPhoto({ avatar: null, metadata: { avatar: "https://evil.example/x.png" } }), null);
  assert.equal(sleeperTeamPhoto({ avatar: "../../etc", metadata: { avatar: "javascript:alert(1)" } }), null);
  assert.equal(sleeperTeamPhoto(undefined), null);
});
