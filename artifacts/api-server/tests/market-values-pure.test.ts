import { strict as assert } from "node:assert";
import { test } from "node:test";
import { resolveMarketValueContext } from "../src/lib/marketValueContext";
import {
  adaptPersistedMarketValueRows,
  calculateMarketValueCoverage,
  marketValueCalculationWarning,
  type PersistedMarketValueRow,
} from "../src/lib/marketValues";

function row(
  canonicalPlayerId: string | null,
  marketValue: string | number | null,
  extras: Partial<PersistedMarketValueRow> = {},
): PersistedMarketValueRow {
  return {
    canonical_player_id: canonicalPlayerId,
    market_value: marketValue,
    resolution_status: "RESOLVED",
    resolution_metadata: {},
    ...extras,
  };
}

test("shared league adapter applies exactly 1.149 once to TE only, preserving raw evidence", () => {
  const rows = Object.freeze([
    ...["TE", "QB", "RB", "WR", "K", "DEF"].map((position) =>
      Object.freeze(row(position, 100, { raw_metadata: { player: { position } } })),
    ),
    Object.freeze(row("zero", 0, { raw_metadata: { player: { position: "TE" } } })),
    Object.freeze(row("missing", null, { raw_metadata: { player: { position: "TE" } } })),
  ]);
  const before = JSON.stringify(rows);
  for (const ppr of [0, 0.5, 1, 1.5]) {
    for (const tep of [0, 0.1, 0.5, 1, 2]) {
      const { context } = resolveMarketValueContext({ season: 2025, settings: {
        pprValue: ppr, teamCount: 12, qbSlots: 1, superflex: false,
        values: { type: 0, rosterPositions: ["QB", "TE", "BN"], scoringSettings: { rec: ppr, bonus_rec_te: tep } },
      } });
      assert.ok(context);
      const result = adaptPersistedMarketValueRows(rows, context);
      assert.equal(result.values.get("TE"), tep > 0 ? 114.9 : 100);
      for (const position of ["QB", "RB", "WR", "K", "DEF"]) assert.equal(result.values.get(position), 100);
      assert.equal(result.values.get("zero"), 0);
      assert.equal(result.values.has("missing"), false);
      assert.equal(result.values.has("absent-player"), false);
      assert.deepEqual(adaptPersistedMarketValueRows(rows, context), result, "repeated reads never compound the adjustment");
    }
  }
  assert.equal(JSON.stringify(rows), before);
});

test("legacy absence diagnostics explain calculation zero without changing provider evidence", () => {
  const historical = "184 Stats Guy player record(s) have no value for the selected format and were excluded from rankings values.";
  const displayed = marketValueCalculationWarning(historical);
  assert.match(displayed, /184 Stats Guy player record/);
  assert.match(displayed, /raw provider data/);
  assert.match(displayed, /\$0\/non-factor for players with valid identities/);
  assert.doesNotMatch(displayed, /excluded from rankings values/);
  assert.match(historical, /excluded from rankings values/);
  assert.equal(marketValueCalculationWarning("Invalid identity mapping."), "Invalid identity mapping.");
});

test("persisted adapter keeps positive/zero values and marks corruption and identity conflicts", () => {
  const adapted = adaptPersistedMarketValueRows([
    row("positive", "125"),
    row("explicit-zero", 0),
    row("absent", null),
    row("malformed", "not-a-number"),
    row("negative", -1),
    row("duplicate", null),
    row("duplicate", 10),
    row("ambiguous", 99, {
      canonical_player_id: null,
      resolution_status: "AMBIGUOUS",
      resolution_metadata: { ambiguousCanonicalPlayerId: "ambiguous" },
    }),
    row("unresolved", 77, { resolution_status: "UNRESOLVED" }),
  ]);

  assert.equal(adapted.values.get("positive"), 125);
  assert.equal(adapted.values.get("explicit-zero"), 0);
  assert.equal(adapted.values.has("absent"), false);
  assert.equal(Number.isNaN(adapted.values.get("malformed")), true);
  assert.equal(Number.isNaN(adapted.values.get("negative")), true);
  assert.equal(Number.isNaN(adapted.values.get("duplicate")), true);
  assert.equal(Number.isNaN(adapted.values.get("ambiguous")), true);
  assert.equal(Number.isNaN(adapted.values.get("unresolved")), true);
  assert.deepEqual([...adapted.duplicateCanonicalIds], ["duplicate"]);
  assert.deepEqual([...adapted.ambiguousCanonicalIds], ["ambiguous"]);
  assert.deepEqual(
    [...adapted.invalidCanonicalIds].sort(),
    ["ambiguous", "duplicate", "malformed", "negative", "unresolved"],
  );
});

test("coverage distinguishes compatible-snapshot absence from invalid values and identity errors", () => {
  const adapted = adaptPersistedMarketValueRows([
    row("positive", 125),
    row("explicit-zero", 0),
    row("absent", null),
    row("malformed", "not-a-number"),
    row("duplicate", 1),
    row("duplicate", null),
    row("ambiguous", 99, {
      canonical_player_id: null,
      resolution_status: "AMBIGUOUS",
      resolution_metadata: { ambiguousCanonicalPlayerId: "ambiguous" },
    }),
  ]);
  const players = [
    { canonicalPlayerId: "positive", providerPlayerId: "positive-provider", rosterStatus: "STARTER", position: "QB", eligiblePositions: ["QB"] },
    { canonicalPlayerId: "explicit-zero", providerPlayerId: "zero-provider", rosterStatus: "STARTER", position: "RB", eligiblePositions: ["RB"] },
    { canonicalPlayerId: "absent", providerPlayerId: "absent-provider", rosterStatus: "BENCH", position: "WR", eligiblePositions: ["WR"] },
    { canonicalPlayerId: "malformed", providerPlayerId: "malformed-provider", rosterStatus: "BENCH", position: "TE", eligiblePositions: ["TE"] },
    { canonicalPlayerId: "duplicate", providerPlayerId: "duplicate-provider", rosterStatus: "BENCH", position: "RB", eligiblePositions: ["RB"] },
    { canonicalPlayerId: "ambiguous", providerPlayerId: "ambiguous-provider", rosterStatus: "BENCH", position: "QB", eligiblePositions: ["QB"] },
    { canonicalPlayerId: null, providerPlayerId: "unmapped-provider", rosterStatus: "BENCH", position: "WR", eligiblePositions: ["WR"] },
    { canonicalPlayerId: null, providerPlayerId: "def-provider", rosterStatus: "BENCH", position: "DEF", eligiblePositions: ["DEF"] },
  ] as const;

  const snapshotCoverage = calculateMarketValueCoverage(
    players,
    adapted.values,
    adapted.ambiguousCanonicalIds,
  );
  assert.equal(snapshotCoverage.activeRosterPlayers, 7);
  assert.equal(snapshotCoverage.activeCanonicalPlayers, 6);
  assert.equal(snapshotCoverage.valuedActiveCanonicalPlayers, 3);
  assert.equal(snapshotCoverage.missingActiveCanonicalPlayers, 2);
  assert.deepEqual(snapshotCoverage.missingCanonicalPlayerIds, ["duplicate", "malformed"]);
  assert.equal(snapshotCoverage.unresolvedActivePlayers, 1);
  assert.equal(snapshotCoverage.ambiguousActivePlayers, 1);

  const unavailableCoverage = calculateMarketValueCoverage(players, undefined);
  assert.equal(unavailableCoverage.activeRosterPlayers, 7);
  assert.equal(unavailableCoverage.valuedActiveCanonicalPlayers, 0);
  assert.equal(unavailableCoverage.missingActiveCanonicalPlayers, 6);
  assert.deepEqual(
    unavailableCoverage.missingCanonicalPlayerIds,
    ["absent", "ambiguous", "duplicate", "explicit-zero", "malformed", "positive"],
  );
});