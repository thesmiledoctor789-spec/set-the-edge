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
test("does not guess multiple-QB/SF, missing persisted settings, or invalid TE premium", () => {
  const unsupported = [
    overview({ qbSlots: 2, values: { type: 2, rosterPositions: ["QB", "QB", "RB"], scoringSettings: { rec: 0.5 } } }),
    overview({ superflex: true, values: { type: 2, rosterPositions: ["QB", "SUPER_FLEX", "SUPER_FLEX"], scoringSettings: { rec: 0.5 } } }),
    overview({ values: { type: 2, rosterPositions: ["QB", "OP", "RB"], scoringSettings: { rec: 0.5 } } }),
    overview({ values: { type: 2, rosterPositions: ["QB", "Q/R/W/T", "RB"], scoringSettings: { rec: 0.5 } } }),
    overview({ values: { type: 2, rosterPositions: ["QB", "Q_R_W_T", "RB"], scoringSettings: { rec: 0.5 } } }),
    overview({ values: { type: 2, rosterPositions: ["QB", "RB"], scoringSettings: { rec: 0.5, bonus_rec_te: -0.5 } } }),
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

test("Keeper uses redraft for either QB format regardless of keeper horizon or dynasty flags", () => {
  for (const type of [1, "keeper"]) {
    for (const sf of [false, true]) {
      for (const keepers of [0, 1, 5, 30]) {
        const result = resolveMarketValueContext(overview({
          superflex: sf,
          isDynasty: true,
          values: {
            type, dynasty: true, keeperCount: keepers, keeperYears: keepers,
            settings: { type, num_keepers: keepers },
            rosterPositions: sf ? ["QB", "SUPER_FLEX", "TE", "BN"] : ["QB", "TE", "BN"],
            scoringSettings: { rec: 0.5 },
          },
        }));
        assert.equal(result.status, "SUPPORTED");
        assert.equal(result.context?.format, sf ? "sf_redraft" : "non_sf_redraft");
        assert.equal(result.context?.isDynasty, false);
      }
    }
  }
});

test("positive TE premium resolves independently of PPR scoring", () => {
  for (const ppr of [0, 0.5, 1, 1.5]) {
    for (const tep of [0, 0.1, 0.5, 1, 2]) {
      const result = resolveMarketValueContext(overview({
        pprValue: ppr,
        values: { type: 0, rosterPositions: ["QB", "TE", "BN"], scoringSettings: { rec: ppr, bonus_rec_te: tep } },
      }));
      assert.equal(result.context?.format, "non_sf_redraft");
      assert.equal(result.context?.tep, tep);
    }
  }
});