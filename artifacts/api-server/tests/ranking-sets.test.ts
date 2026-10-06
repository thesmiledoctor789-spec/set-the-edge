import assert from "node:assert/strict";
import { test } from "node:test";
import { CopyRankingSetBody, UpdateRankingSetBody } from "@workspace/api-zod";
import { expectedRevision, projectRankingSetEntries, rankingSetBody, rankingSetContext, validateRankingOrder, validateRankingTiers } from "../src/lib/rankingSets";

const draft = { name: " My rankings ", season: 2026, mode: "DRAFT", scoringFormat: "PPR" };
test("tier validation rejects malformed configuration, incomplete assignments and noncontiguous order", () => {
  const tiers = [{ id: "s", name: " Elite " }, { id: "a", name: "Next" }];
  const assignments = [{ canonicalPlayerId: "p", tierId: "s" }, { canonicalPlayerId: "q", tierId: "a" }, { canonicalPlayerId: "r", tierId: null }];
  assert.deepEqual(validateRankingTiers(tiers, assignments, ["p", "q", "r"]), {
    tiers: [{ id: "s", name: "Elite" }, { id: "a", name: "Next" }], tierIds: ["s", "a", null],
  });
  for (const config of [null, {}, [null], [{ id: "", name: "x" }], [{ id: " x", name: "x" }],
    [{ id: "x".repeat(121), name: "x" }], [{ id: "x", name: " " }], [{ id: "x", name: "x".repeat(61) }],
    [{ id: "x", name: "x", extra: 1 }], [tiers[0], tiers[0]]]) {
    assert.throws(() => validateRankingTiers(config, assignments, ["p", "q", "r"]));
  }
  for (const assignment of [null, [], assignments.slice(1), [...assignments, assignments[0]],
    assignments.map(a => ({ ...a, tierId: "unknown" })),
    assignments.map(a => ({ ...a, canonicalPlayerId: "p" })),
    assignments.map(a => ({ canonicalPlayerId: a.canonicalPlayerId })),
    assignments.map(a => ({ ...a, extra: true }))]) {
    assert.throws(() => validateRankingTiers(tiers, assignment, ["p", "q", "r"]));
  }
  for (const ids of [["q", "p", "r"], ["p", "r", "q"]]) assert.throws(() => validateRankingTiers(tiers, assignments, ids));
  assert.deepEqual(validateRankingTiers([], assignments.map(a => ({ ...a, tierId: null })), ["p", "q", "r"]).tiers, []);
});
test("generated partial copy/update bodies preserve omitted context without defaults", () => {
  const previous = rankingSetContext({ ...draft, mode: "WEEKLY", week: 3, scoringFormat: "STANDARD" });
  for (const parsed of [
    CopyRankingSetBody.parse({ expectedRevision: 1, name: "Copied" }),
    UpdateRankingSetBody.parse({ expectedRevision: 1, name: "Renamed" }),
    UpdateRankingSetBody.parse({ expectedRevision: 1 }),
  ]) {
    for (const key of ["mode", "scoringFormat", "season", "week"]) assert.equal(Object.hasOwn(parsed, key), false, key);
    const merged = rankingSetContext(parsed, previous);
    assert.equal(merged.mode, "WEEKLY");
    assert.equal(merged.scoringFormat, "STANDARD");
    assert.equal(merged.week, 3);
    assert.equal(merged.season, 2026);
  }
});
test("ranking contexts validate typed input, registry modes/scoring, and conditional week", () => {
  assert.equal(rankingSetContext(draft).name, "My rankings");
  for (const mode of ["DRAFT", "REST_OF_SEASON", "WEEKLY"]) {
    for (const scoringFormat of ["PPR", "HALF_PPR", "STANDARD"]) {
      assert.equal(rankingSetContext({ ...draft, mode, scoringFormat, week: mode === "WEEKLY" ? 18 : null }).scoringFormat, scoringFormat);
    }
  }
  for (const patch of [
    { name: "" }, { name: " ".repeat(5) }, { name: "x".repeat(121) }, { name: null },
    { season: "2026" }, { season: 1999 }, { season: 2101 }, { season: 2026.5 }, { season: null },
    { mode: "FUTURE" }, { scoringFormat: "HALF" }, { week: 1 }, { mode: "WEEKLY" },
    ...[0, 19, 1.5, "3", null].map(week => ({ mode: "WEEKLY", week })),
  ]) assert.throws(() => rankingSetContext({ ...draft, ...patch }), undefined, JSON.stringify(patch));
  const weekly = rankingSetContext({ ...draft, mode: "WEEKLY", week: 3 });
  assert.equal(rankingSetContext({ name: "copy" }, weekly).week, 3);
  assert.equal(rankingSetContext({ mode: "DRAFT" }, weekly).week, null);
  assert.throws(() => rankingSetContext({ mode: "WEEKLY" }, rankingSetContext(draft)));
  assert.throws(() => rankingSetContext({ mode: "DRAFT", week: 3 }, weekly));
});
test("strict bodies, revisions and exact permutations reject repair/insertion/deletion", () => {
  for (const body of [null, [], "bad", { ownerUserId: "spoof" }, { tierId: "a" }]) assert.throws(() => rankingSetBody(body, ["name"]));
  for (const revision of [null, undefined, "1", 0, -1, 1.5, Infinity]) assert.throws(() => expectedRevision(revision));
  assert.equal(expectedRevision(1), 1);
  assert.deepEqual(validateRankingOrder(["b", "a"], ["a", "b"]), ["b", "a"]);
  for (const order of [null, ["a"], ["a", "a"], ["a", "b", "c"], ["a", "kicker"], ["a", 4]]) assert.throws(() => validateRankingOrder(order, ["a", "b"]));
});
test("ranking-set market projection preserves raw null and is independent of saved rank/order", () => {
  const baseline = {
    players: [
      { canonicalPlayerId: "valued", rank: 1, marketValue: 37, valueStatus: "PROVIDER_VALUE" },
      { canonicalPlayerId: "raw-null", rank: 2, marketValue: null, valueStatus: "MISSING_AS_ZERO" },
    ],
  } as unknown as Parameters<typeof projectRankingSetEntries>[1];
  const entries = [
    { canonicalPlayerId: "raw-null", rank: 1, tierId: null, note: null, playerName: "Null", position: "RB", team: null },
    { canonicalPlayerId: "unavailable", rank: 2, tierId: null, note: null, playerName: "Saved", position: null, team: null },
    { canonicalPlayerId: "valued", rank: 3, tierId: null, note: null, playerName: "Value", position: "WR", team: "BUF" },
  ];
  assert.deepEqual(projectRankingSetEntries(entries, baseline).map(entry => [
    entry.canonicalPlayerId, entry.rank, entry.marketRank, entry.marketValue, entry.valueStatus,
  ]), [
    ["raw-null", 1, 2, null, "MISSING_AS_ZERO"],
    ["unavailable", 2, null, null, "UNAVAILABLE"],
    ["valued", 3, 1, 37, "PROVIDER_VALUE"],
  ]);
});

test("market position rank uses the entire baseline, including players absent from the saved set", () => {
  const baseline = { players: [
    { canonicalPlayerId: "wr", rank: 2, position: "WR" },
    { canonicalPlayerId: "rb2", rank: 5, position: "RB" },
    { canonicalPlayerId: "rb1", rank: 1, position: "RB" },
  ] } as unknown as Parameters<typeof projectRankingSetEntries>[1];
  const result = projectRankingSetEntries([
    { canonicalPlayerId: "rb2", rank: 1, tierId: "s", note: null, playerName: "RB", position: "RB", team: null },
  ], baseline);
  assert.equal(result[0].marketPositionRank, 2);
  assert.equal(result[0].marketRank, 5);
});