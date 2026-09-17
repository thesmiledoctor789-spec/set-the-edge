import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  FINALIZATION_RULE_DESCRIPTION,
  FINALIZATION_SCHEDULE_BUFFER_HOURS,
  FANTASY_WEEK_FINALIZATION_TIME_ZONE,
  getFantasyWeekFinalizationCutoff,
} from "../src/lib/fantasyWeekFinalization";

const instant = (value: string) => new Date(value);

test("documents a DraftIQu cutoff distinct from a Sleeper completion flag", () => {
  assert.equal(FANTASY_WEEK_FINALIZATION_TIME_ZONE, "America/Chicago");
  assert.match(FINALIZATION_RULE_DESCRIPTION, /Tuesday 02:00 America\/Chicago/);
  assert.match(FINALIZATION_RULE_DESCRIPTION, /six hours after the latest scheduled kickoff/);
  assert.match(FINALIZATION_RULE_DESCRIPTION, /not a guaranteed final whistle/);
  assert.match(FINALIZATION_RULE_DESCRIPTION, /not a Sleeper completion flag/);
  assert.equal(FINALIZATION_SCHEDULE_BUFFER_HOURS, 6);
});

test("returns the 2026 Week 1 Tuesday cutoff and supports before/at/after checks", () => {
  const cutoff = getFantasyWeekFinalizationCutoff(2026, 1);
  assert.deepEqual(cutoff, instant("2026-09-15T07:00:00.000Z"));
  assert.equal(instant("2026-09-15T06:59:59.999Z") >= cutoff!, false);
  assert.equal(instant("2026-09-15T07:00:00.000Z") >= cutoff!, true);
  assert.equal(instant("2026-09-15T07:00:00.001Z") >= cutoff!, true);
});

test("handles daylight-saving transition without using the server timezone", () => {
  const previousTimezone = process.env.TZ;
  process.env.TZ = "Pacific/Honolulu";
  try {
    assert.deepEqual(
      getFantasyWeekFinalizationCutoff("2026", 7),
      instant("2026-10-27T07:00:00.000Z"),
    );
    assert.deepEqual(
      getFantasyWeekFinalizationCutoff(2026, 8),
      instant("2026-11-03T08:00:00.000Z"),
    );
  } finally {
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  }
});

test("uses a late unusual-week kickoff override so cutoff never precedes it", () => {
  const cutoff = getFantasyWeekFinalizationCutoff(2026, 1, {
    lastScheduledKickoffUtc: "2026-09-15T08:30:00.000Z",
  });
  assert.deepEqual(cutoff, instant("2026-09-22T07:00:00.000Z"));
  assert.equal(cutoff! > instant("2026-09-15T08:30:00.000Z"), true);
});

test("uses the conservative buffer for an unusual Tuesday kickoff", () => {
  const cutoff = getFantasyWeekFinalizationCutoff(2026, 1, {
    // 01:00 CT on Tuesday; the normal 02:00 CT boundary is only one hour
    // later, so the six-hour policy buffer must move the cutoff to 07:00 CT.
    lastScheduledKickoffUtc: "2026-09-15T06:00:00.000Z",
  });
  assert.deepEqual(cutoff, instant("2026-09-15T12:00:00.000Z"));
  assert.equal(
    cutoff! >= instant("2026-09-15T06:00:00.000Z"),
    true,
  );
});

test("supports the later 2026 schedule weeks, including week 18 limitation", () => {
  assert.deepEqual(
    getFantasyWeekFinalizationCutoff(2026, 17),
    instant("2027-01-05T08:00:00.000Z"),
  );
  assert.deepEqual(
    getFantasyWeekFinalizationCutoff(2026, 18),
    instant("2027-01-12T08:00:00.000Z"),
  );
});

test("returns null for unsupported or invalid seasons and weeks", () => {
  for (const [season, week] of [
    [2025, 1],
    [2027, 1],
    [2026, 0],
    [2026, 19],
    [2026, 1.5],
    ["", 1],
    ["not-a-season", 1],
  ] as const) {
    assert.equal(getFantasyWeekFinalizationCutoff(season, week), null);
  }
});
