import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "pg";
import { missingEligibleRankingPlayers, restoredRankingEntries } from "../src/lib/rankingSets";
import { bootstrapRankingMarketIdentities, matchingSleeperCandidateIds } from "../src/lib/rankingPlayerCandidates";
import { publishedContentHash } from "../src/lib/rankingHistory";

test("append candidates contain only new positive verified market players; unavailable evidence cannot remove rows", () => {
  const baseline = {
    baseline: { snapshotId: "latest" },
    players: [
      { canonicalPlayerId: "saved", marketValue: 900, valueStatus: "PROVIDER_VALUE" },
      { canonicalPlayerId: "ollie", marketValue: 20, valueStatus: "PROVIDER_VALUE" },
      { canonicalPlayerId: "zero", marketValue: 0, valueStatus: "PROVIDER_VALUE" },
      { canonicalPlayerId: "missing", marketValue: null, valueStatus: "MISSING_AS_ZERO" },
    ],
  } as unknown as Parameters<typeof missingEligibleRankingPlayers>[1];
  const saved = [{ canonicalPlayerId: "saved" }, { canonicalPlayerId: "retired" }];
  assert.deepEqual(missingEligibleRankingPlayers(saved, baseline).map(p => p.canonicalPlayerId), ["ollie"]);
  assert.deepEqual(missingEligibleRankingPlayers(saved, { ...baseline, baseline: null }), []);
  assert.deepEqual(saved, [{ canonicalPlayerId: "saved" }, { canonicalPlayerId: "retired" }]);
});

test("historical restore preserves historical order and notes; current-only players retain notes but append unassigned", () => {
  const old = [
    { canonicalPlayerId: "b", rank: 1, tierId: "old", note: "old opinion" },
    { canonicalPlayerId: "a", rank: 2, tierId: null, note: null },
  ];
  const current = [
    { canonicalPlayerId: "a", rank: 1, tierId: "new", note: "new opinion" },
    { canonicalPlayerId: "c", rank: 2, tierId: "new", note: "keep new player" },
    { canonicalPlayerId: "b", rank: 3, tierId: null, note: "current B note" },
  ];
  assert.deepEqual(restoredRankingEntries(old, current, false), [
    old[0], old[1], { canonicalPlayerId: "c", rank: 3, tierId: null, note: "keep new player" },
  ]);
  assert.equal(restoredRankingEntries(old, current, true)[0].note, "current B note", "legacy absent notes are never fabricated");
  assert.equal(restoredRankingEntries([], current, false).length, current.length, "empty historical snapshots retain all current players");
});

test("strict full-name and position candidate search returns ambiguity rather than merging names", () => {
  const catalog = new Map([
    ["one", { full_name: "Ollie Gordon II", position: "RB", team: "MIA" }],
    ["two", { full_name: "Ollie Gordon", position: "RB", team: "BUF" }],
    ["three", { full_name: "Ollie Gordon", position: "WR", team: "KC" }],
    ["four", { full_name: "Oliver Gordon", position: "RB", team: "MIA" }],
  ]);
  assert.deepEqual(matchingSleeperCandidateIds(catalog, " OLLIE GORDON ", "RB"), ["one", "two"]);
  assert.deepEqual(matchingSleeperCandidateIds(catalog, "O. Gordon", "RB"), []);
  assert.deepEqual(matchingSleeperCandidateIds(catalog, "Ollie Gordon", "WR"), ["three"]);
});

test("publication hashes capture notes and all configured tiers including unused tiers", () => {
  const entries = [{ canonicalPlayerId: "a", overallRank: 1, positionalRank: 1, tier: null, note: "thought" }];
  const tiers = [{ id: "empty-tier", name: "Unused" }];
  assert.notEqual(publishedContentHash(entries, tiers), publishedContentHash([{ ...entries[0], note: "changed" }], tiers));
  assert.notEqual(publishedContentHash(entries, tiers), publishedContentHash(entries, [{ ...tiers[0], name: "Renamed" }]));
});

test("Sleeper bootstrap failure reports warnings without modifying or removing any persisted ranking rows", async () => {
  const queries: string[] = [];
  const database = { query: async (sql: string) => {
    queries.push(sql);
    return { rows: [{ provider_player_id: "new-sleeper-id" }] };
  } } as unknown as Pool;
  let materialized = false;
  const warnings = await bootstrapRankingMarketIdentities(database, {
    fetchCatalog: async () => { throw new Error("provider outage"); },
    materialize: async () => { materialized = true; return []; },
  });
  assert.equal(materialized, false);
  assert.match(warnings[0], /unavailable.*retained/);
  assert.equal(queries.length, 1);
  assert.ok(queries.every(sql => !/\b(DELETE|UPDATE|INSERT)\b/i.test(sql)));
});

test("ESPN enrichment failures retain canonical candidates and surface explicit warnings", async () => {
  const database = { query: async () => ({ rows: [{ provider_player_id: "new" }] }) } as unknown as Pool;
  const candidates = [{ canonicalPlayerId: "canonical-new", sleeperId: "new", playerName: "New Player", position: "RB", team: "MIA", espnId: null }];
  const warnings = await bootstrapRankingMarketIdentities(database, {
    fetchCatalog: async () => new Map(),
    materialize: async () => candidates,
    enrich: async () => { throw new Error("ESPN unavailable"); },
  });
  assert.equal(candidates[0].canonicalPlayerId, "canonical-new");
  assert.match(warnings[0], /ESPN.*unavailable/);
});
