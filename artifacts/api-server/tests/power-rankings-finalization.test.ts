import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  evaluateMatchupFinalization,
  type FinalizationMatchup,
} from "../src/lib/powerRankingsFinalization";

const teams = [
  { teamId: "team-a", providerTeamId: "a" },
  { teamId: "team-b", providerTeamId: "b" },
];

function matchup(
  overrides: Partial<FinalizationMatchup> = {},
): FinalizationMatchup {
  return {
    season: 2026,
    week: 1,
    matchupId: "1",
    completionState: "UNKNOWN",
    participants: [
      { teamId: "team-a", providerTeamId: "a" },
      { teamId: "team-b", providerTeamId: "b" },
    ],
    ...overrides,
  };
}

test("does not derive completion before the cutoff or without an injected clock", () => {
  const before = evaluateMatchupFinalization(
    matchup(),
    teams,
    2026,
    new Date("2026-09-15T06:59:59.999Z"),
  );
  assert.equal(before.completionState, "UNKNOWN");
  assert.equal(before.cutoffPassed, false);
  assert.equal(
    evaluateMatchupFinalization(matchup(), teams, 2026).completionState,
    "UNKNOWN",
  );
});

test("derives valid historical completion at and after the cutoff", () => {
  for (const now of [
    "2026-09-15T07:00:00.000Z",
    "2026-09-16T00:00:00.000Z",
  ]) {
    const result = evaluateMatchupFinalization(
      matchup(),
      teams,
      2026,
      new Date(now),
    );
    assert.equal(result.completionState, "COMPLETE");
    assert.equal(result.structurallyValid, true);
    assert.equal(result.invalidatesSos, false);
  }
});

test("keeps current and future weeks UNKNOWN before their cutoffs", () => {
  for (const week of [2, 3]) {
    const result = evaluateMatchupFinalization(
      matchup({ week }),
      teams,
      2026,
      new Date("2026-09-21T23:00:00.000Z"),
    );
    assert.equal(result.completionState, "UNKNOWN");
    assert.equal(result.cutoffPassed, false);
  }
});

test("preserves valid provider completion but downgrades malformed provider completion", () => {
  assert.equal(
    evaluateMatchupFinalization(
      matchup({ completionState: "COMPLETE" }),
      teams,
      2026,
    ).completionState,
    "COMPLETE",
  );
  const malformed = evaluateMatchupFinalization(
    matchup({
      completionState: "COMPLETE",
      participants: [
        { teamId: "team-a", providerTeamId: "a" },
        { teamId: "team-a", providerTeamId: "a" },
      ],
    }),
    teams,
    2026,
  );
  assert.equal(malformed.completionState, "UNKNOWN");
  assert.equal(malformed.invalidatesSos, true);
});

test("requires a numeric matchup id and two unique unambiguous known teams", () => {
  for (const participants of [
    [
      { teamId: "team-a", providerTeamId: "a" },
      { teamId: "team-b", providerTeamId: "b" },
      { teamId: "team-a", providerTeamId: "a" },
    ],
    [
      { teamId: "team-a", providerTeamId: "a" },
      { teamId: "unknown", providerTeamId: "x" },
    ],
  ]) {
    const result = evaluateMatchupFinalization(
      matchup({ participants }),
      teams,
      2026,
      new Date("2026-09-16T00:00:00.000Z"),
    );
    assert.equal(result.completionState, "UNKNOWN");
    assert.equal(result.invalidatesSos, true);
  }
  const invalidId = evaluateMatchupFinalization(
    matchup({ matchupId: "not-a-number" }),
    teams,
    2026,
    new Date("2026-09-16T00:00:00.000Z"),
  );
  assert.equal(invalidId.completionState, "UNKNOWN");
  assert.equal(invalidId.structurallyValid, false);
});

test("uses the league season, not the matchup season alone", () => {
  const result = evaluateMatchupFinalization(
    matchup({ season: 2025 }),
    teams,
    2026,
    new Date("2026-09-16T00:00:00.000Z"),
  );
  assert.equal(result.completionState, "UNKNOWN");
  assert.equal(result.sameSeason, false);
  assert.equal(result.structurallyValid, false);
});