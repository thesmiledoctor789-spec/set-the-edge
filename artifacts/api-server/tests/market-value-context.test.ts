import { strict as assert } from "node:assert";
import { test } from "node:test";
import { resolveMarketValueContext } from "../src/lib/marketValueContext";
import { marketValueSnapshotIdentity } from "../src/lib/marketValues";

function overview(changes: Record<string, unknown> = {}) {
  return { league: { season: "2025", settings: {
    pprValue: 0.5, teamCount: 12, qbSlots: 1, superflex: false,
    values: { type: 2, rosterPositions: ["QB", "RB", "WR", "TE", "FLEX", "BN"], scoringSettings: { rec: 0.5 } },
    ...changes,
  } } };
}
test("maps the only four persisted settings combinations to exact Stats Guy formats", () => {
  const cases: Array<[boolean, number, string]> = [
    [true, 0, "non_sf_dynasty"], [true, 1, "sf_dynasty"],
    [false, 0, "non_sf_redraft"], [false, 1, "sf_redraft"],
  ];
  for (const [dynasty, sf, format] of cases) {
    const result = resolveMarketValueContext(overview({
      superflex: sf === 1,
      values: { type: dynasty ? 2 : 0, rosterPositions: sf ? ["QB", "SUPER_FLEX", "RB", "BN"] : ["QB", "RB", "BN"], scoringSettings: { rec: 0.5 } },
    }));
    assert.equal(result.status, "SUPPORTED");
    assert.equal(result.context?.format, format);
    assert.equal(result.context?.ppr, 0.5);
    assert.equal(result.context?.numTeams, 12);
    assert.equal(result.context?.tep, 0);
  }
});
test("does not guess keeper/mode, multiple-QB/SF, missing persisted settings, or TE premium", () => {
  const unsupported = [
    overview({ values: { type: 1, rosterPositions: ["QB", "RB"], scoringSettings: { rec: 0.5 } } }),
    overview({ qbSlots: 2, values: { type: 2, rosterPositions: ["QB", "QB", "RB"], scoringSettings: { rec: 0.5 } } }),
    overview({ superflex: true, values: { type: 2, rosterPositions: ["QB", "SUPER_FLEX", "SUPER_FLEX"], scoringSettings: { rec: 0.5 } } }),
    overview({ values: { type: 2, rosterPositions: ["QB", "OP", "RB"], scoringSettings: { rec: 0.5 } } }),
    overview({ values: { type: 2, rosterPositions: ["QB", "Q/R/W/T", "RB"], scoringSettings: { rec: 0.5 } } }),
    overview({ values: { type: 2, rosterPositions: ["QB", "Q_R_W_T", "RB"], scoringSettings: { rec: 0.5 } } }),
    overview({ values: { type: 2, rosterPositions: ["QB", "RB"], scoringSettings: { rec: 0.5, bonus_rec_te: 0.5 } } }),
    overview({ values: { type: 2, rosterPositions: ["QB", "RB"] } }),
  ];
  for (const input of unsupported) {
    const result = resolveMarketValueContext(input);
    assert.equal(result.status, "UNSUPPORTED");
    assert.equal(result.context, null);
    assert.ok(result.reasons.length > 0);
  }
});
test("snapshot identity is driven by provider valuesAsOf, preserving distinct A-B-A observations", () => {
  const a = marketValueSnapshotIdentity("compatible-context", "2025-08-01T00:00:00.000Z");
  const sameA = marketValueSnapshotIdentity("compatible-context", "2025-08-01T00:00:00.000Z");
  const b = marketValueSnapshotIdentity("compatible-context", "2025-08-02T00:00:00.000Z");
  const restoredA = marketValueSnapshotIdentity("compatible-context", "2025-08-03T00:00:00.000Z");
  assert.equal(a, sameA, "same provider timestamp must reuse the snapshot identity");
  assert.notEqual(a, b);
  assert.notEqual(a, restoredA, "A values with a new provider timestamp are a new historical observation");
});