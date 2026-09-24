import assert from "node:assert/strict";
import { test } from "node:test";
import { GetRankingsBaselineResponse } from "@workspace/api-zod";
import { buildRankingsBaseline, parseRankingsQuery, selectRankingSnapshot, type RankingSnapshot, type RankingCanonicalPlayer, type RankingProviderRow, type RankingIdentity } from "../src/lib/rankingsBaseline";

const now = new Date("2026-08-01T12:00:00Z");
const query = parseRankingsQuery({ season: "2026" }, now);
const snapshot: RankingSnapshot = {
  id: "a", provider: "statsguy", provider_version: "market-value-context-v2", season: 2026,
  context: { version: "market-value-context-v2", season: 2026, format: "non_sf_redraft", isDynasty: false, tep: 1, providerValueAsOf: now.toISOString() },
  retrieved_at: now, last_observed_at: now,
};
const player = (id: string, extra: Partial<RankingCanonicalPlayer> = {}): RankingCanonicalPlayer => ({
  id, display_name: `Canonical ${id}`, position: "TE", nfl_team: "NE", is_active: true, ...extra,
});
const row = (id: string | null, value: string | number | null, extra: Partial<RankingProviderRow> = {}): RankingProviderRow => ({
  canonical_player_id: id, provider_player_id: id ? `s-${id}` : undefined, market_value: value, resolution_status: "RESOLVED", resolution_metadata: {}, raw_metadata: { player: { position: "TE", name: "Ignored provider name" } }, ...extra,
});
const identitiesFor = (canonicalPlayers: RankingCanonicalPlayer[]): RankingIdentity[] =>
  [...new Set(canonicalPlayers.map(candidate => candidate.id))].map(id => ({
    provider_player_id: `s-${id}`,
    canonical_player_id: id,
  }));
const build = (canonicalPlayers: RankingCanonicalPlayer[], rows: RankingProviderRow[], extra: Partial<Parameters<typeof buildRankingsBaseline>[0]> = {}) =>
  buildRankingsBaseline({ query, snapshot, canonicalPlayers, rows, identities: identitiesFor(canonicalPlayers), now, ...extra });

test("no snapshot is NOT_READY, never fabricated zeroes; generated contract accepts both states", () => {
  const absent = build([player("a")], [], { snapshot: null });
  assert.equal(absent.status, "NOT_READY");
  assert.equal(absent.baseline, null);
  assert.deepEqual(absent.players, []);
  GetRankingsBaselineResponse.parse(absent);
  GetRankingsBaselineResponse.parse(build([player("a")], [row("a", 8)]));
});

test("null/absent values are explicit zero; valid zero, fractional values and canonical metadata retained; no TEP", () => {
  const rows = [row("a", "100.125"), row("b", 0), row("c", null)];
  const before = JSON.stringify(rows);
  const result = build(["d", "c", "b", "a"].map(id => player(id)), rows);
  assert.deepEqual(result.players.map(p => [p.rank, p.canonicalPlayerId, p.marketValue, p.baselineValue, p.valueStatus]), [
    [1, "a", 100.125, 100.125, "PROVIDER_VALUE"], [2, "b", 0, 0, "PROVIDER_VALUE"],
    [3, "c", null, 0, "MISSING_AS_ZERO"], [4, "d", null, 0, "MISSING_AS_ZERO"],
  ]);
  assert.equal(result.players[0].playerName, "Canonical a");
  assert.equal(result.diagnostics.missingAsZero, 2);
  assert.equal(JSON.stringify(rows), before);
});

test("malformed, negative, nonfinite, oversized and duplicate evidence cannot become absence", () => {
  const invalid = ["bad", -1, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, ""];
  const rows = invalid.map((v, i) => row(String(i), v));
  rows.push(row("dup", 3), row("dup", null));
  const result = build([...invalid.map((_, i) => player(String(i))), player("dup")], rows);
  assert.equal(result.players.length, 0);
  assert.equal(result.diagnostics.excludedInvalid, 7);
  assert.equal(result.diagnostics.missingAsZero, 0);
});

test("ambiguous, unresolved and inconsistent mappings block canonical candidates without guessed identity", () => {
  const result = build(["a", "b", "c", "d"].map(id => player(id)), [
    row(null, 5, { resolution_status: "AMBIGUOUS", resolution_metadata: { ambiguousCanonicalPlayerId: "a" } }),
    row(null, null, { resolution_status: "UNRESOLVED", provider_player_id: "s-b" }),
    row("c", 20, { provider_player_id: "s-d" }),
    row(null, null, { resolution_status: "UNRESOLVED" }),
  ], { identities: [
    { provider_player_id: "s-b", canonical_player_id: "b" },
    { provider_player_id: "s-d", canonical_player_id: "d" },
  ] });
  assert.deepEqual(result.players, []);
  assert.equal(result.diagnostics.excludedIdentity, 5);
  assert.equal(result.diagnostics.missingAsZero, 0);
});

test("inactive, unsupported positions and duplicate canonical identities excluded", () => {
  const result = build([
    player("inactive", { is_active: false }), player("k", { position: "K" }),
    player("def", { position: "DEF" }), player("null", { position: null }),
    player("dup"), player("dup"), ...["QB", "RB", "WR", "TE"].map(position => player(position, { position })),
  ], []);
  assert.equal(result.players.length, 4);
  assert.equal(result.diagnostics.excludedInactive, 1);
  assert.equal(result.diagnostics.excludedUnsupportedPosition, 3);
  assert.equal(result.diagnostics.excludedIdentity, 1);
});

test("snapshot selection uses compatible format/version/season and provider time, not retrieval; stable ties", () => {
  const old = { ...snapshot, id: "old", context: { ...snapshot.context as object, providerValueAsOf: "2026-07-01T00:00:00Z" }, last_observed_at: "2030-01-01" };
  const bad = { ...snapshot, id: "bad", context: { ...snapshot.context as object, providerValueAsOf: "invalid" } };
  const wrong = [
    { ...snapshot, provider: "other" }, { ...snapshot, provider_version: "v1" }, { ...snapshot, season: 2025 },
    { ...snapshot, context: { ...snapshot.context as object, version: "v1" } },
    ...["sf_redraft", "non_sf_dynasty"].map(format => ({ ...snapshot, context: { ...snapshot.context as object, format } })),
    { ...snapshot, context: { ...snapshot.context as object, isDynasty: true } },
  ];
  assert.equal(selectRankingSnapshot(wrong, 2026), null);
  assert.equal(selectRankingSnapshot([old, bad, { ...snapshot, id: "z" }, snapshot], 2026)?.id, "a");
  assert.equal(selectRankingSnapshot([bad, old], 2026)?.id, "old");
});

test("production identity evidence requires active mapping; missing/inactive mappings cannot validate resolved rows", () => {
  const missing = build([player("a")], [row("a", 50, { provider_player_id: "s-a" })], { identities: [] });
  assert.equal(missing.players.length, 0);
  assert.equal(missing.diagnostics.excludedIdentity, 1);
  const valid = build([player("a")], [row("a", 50, { provider_player_id: "s-a" })], {
    identities: [{ provider_player_id: "s-a", canonical_player_id: "a" }],
  });
  assert.equal(valid.players[0].marketValue, 50);
});

test("synthetic-looking canonical fixtures are rejected by missing identity evidence, not names or teams", () => {
  const canonicalPlayers = [
    player("second", { display_name: "Second Player", position: "RB", nfl_team: "TST" }),
    player("dual", { display_name: "Dual Eligible Player", position: "RB", nfl_team: "TST" }),
    player("ordinary", { display_name: "Ordinary Fixture", position: "RB", nfl_team: "NE" }),
    player("legitimate", { display_name: "Second Player", position: "RB", nfl_team: "TST" }),
  ];
  const result = build(canonicalPlayers, [], {
    identities: [{ provider_player_id: "real-sleeper-id", canonical_player_id: "legitimate" }],
  });
  assert.deepEqual(result.players.map(candidate => candidate.canonicalPlayerId), ["legitimate"]);
  assert.equal(result.players[0].valueStatus, "MISSING_AS_ZERO");
  assert.equal(result.players[0].marketValue, null);
  assert.equal(result.diagnostics.excludedIdentity, 3);
});

test("multiple mappings per canonical and ambiguous provider mappings are rejected", () => {
  const result = build(["one", "two", "three"].map(id => player(id)), [], {
    identities: [
      { provider_player_id: "one-a", canonical_player_id: "one" },
      { provider_player_id: "one-b", canonical_player_id: "one" },
      { provider_player_id: "shared", canonical_player_id: "two" },
      { provider_player_id: "shared", canonical_player_id: "three" },
    ],
  });
  assert.deepEqual(result.players, []);
  assert.equal(result.diagnostics.excludedIdentity, 3);
  assert.equal(result.diagnostics.missingAsZero, 0);
});

test("48-hour freshness boundary, unknown/invalid and future timestamps safe and stale", () => {
  for (const [asOf, expected] of [
    ["2026-07-30T12:00:00Z", "READY"], ["2026-07-30T11:59:59Z", "STALE"],
    [null, "STALE"], ["nonsense", "STALE"], ["2027-01-01T00:00:00Z", "STALE"],
  ]) {
    const result = build([], [], { snapshot: { ...snapshot, context: { ...snapshot.context as object, providerValueAsOf: asOf }, retrieved_at: "invalid" } });
    assert.equal(result.status, expected);
    assert.equal(result.baseline?.retrievedAt, null);
    GetRankingsBaselineResponse.parse(result);
  }
});

test("all nine mode/scoring combinations are identical seeds with distinct request state", () => {
  for (const mode of ["DRAFT", "REST_OF_SEASON", "WEEKLY"]) for (const scoringFormat of ["PPR", "HALF_PPR", "STANDARD"]) {
    const query = parseRankingsQuery({ mode, scoringFormat, season: "2026", ...(mode === "WEEKLY" ? { week: "18" } : {}) });
    const result = build([player("a")], [row("a", 8)], { query });
    assert.equal(result.players[0].marketValue, 8);
    assert.equal(result.mode, mode);
    assert.equal(result.scoringFormat, scoringFormat);
    assert.match(result.warnings[0], /Seed-only/);
  }
  assert.equal(parseRankingsQuery({}, now).season, 2026);
});