import { strict as assert } from "node:assert";
import { test } from "node:test";

import { projectSleeperStandingPoints } from "../src/lib/sleeperStandingPoints";

test("projects the official Sleeper whole-plus-hundredths standing example", () => {
  assert.deepEqual(
    projectSleeperStandingPoints({
      fpts: 1617,
      fpts_decimal: 78,
      fpts_against: 1670,
      fpts_against_decimal: 32,
    }),
    { pointsFor: "1617.78", pointsAgainst: "1670.32" },
  );
});

test("preserves zero and fractional hundredths without inventing a whole", () => {
  assert.deepEqual(
    projectSleeperStandingPoints({
      fpts: 0,
      fpts_decimal: 0,
      fpts_against: "90",
      fpts_against_decimal: "87.5",
    }),
    { pointsFor: "0", pointsAgainst: "90.875" },
  );
  assert.deepEqual(
    projectSleeperStandingPoints({ fpts_decimal: 78, fpts_against_decimal: 32 }),
    { pointsFor: null, pointsAgainst: null },
  );
});

test("does not treat potential points as points against", () => {
  assert.deepEqual(
    projectSleeperStandingPoints({ fpts: 100, ppts: 250 }),
    { pointsFor: "100", pointsAgainst: null },
  );
});

test("returns unknown for invalid provider values while retaining valid whole-only values", () => {
  assert.deepEqual(
    projectSleeperStandingPoints({
      fpts: 100,
      fpts_decimal: "not-a-number",
      fpts_against: 0,
    }),
    { pointsFor: null, pointsAgainst: "0" },
  );
  assert.deepEqual(
    projectSleeperStandingPoints({ fpts: 100, fpts_against: 90 }),
    { pointsFor: "100", pointsAgainst: "90" },
  );
});