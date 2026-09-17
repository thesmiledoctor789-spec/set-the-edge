import {
  WEEKLY_ROLLOVER_HOUR,
  WEEKLY_ROLLOVER_TZ,
  WEEKLY_ROLLOVER_WEEKDAY,
} from "./playerProps/config.js";

/**
 * DraftIQu's fantasy-week rule is deliberately not a Sleeper completion flag.
 * A persisted matchup can be used for historical SOS after the next Tuesday
 * at 02:00 in the application timezone, provided the matchup itself is valid.
 */
export const FINALIZATION_RULE_DESCRIPTION =
  "DraftIQu finalizes a fantasy scoring week at the later of Tuesday 02:00 America/Chicago after that week's final scheduled NFL game or six hours after the latest scheduled kickoff; this is a conservative DraftIQu policy cutoff, not a guaranteed final whistle and not a Sleeper completion flag.";

export const FANTASY_WEEK_FINALIZATION_TIME_ZONE = WEEKLY_ROLLOVER_TZ;
export const FINALIZATION_SCHEDULE_BUFFER_HOURS = 6;

/**
 * Last scheduled kickoff by week, generated from the ESPN schedule bundled in
 * artifacts/record-predictor/src/data/season2026.ts (SCHEDULE). Keeping this
 * compact map local avoids making the API server depend on a frontend artifact.
 *
 * Week 18 is retained for completeness, although postseason/regular-season
 * league settings may not use it. Future seasons return null until a schedule
 * is deliberately added.
 */
const LAST_SCHEDULED_KICKOFF_UTC: Readonly<
  Record<string, Readonly<Record<number, string>>>
> = {
  "2026": {
    1: "2026-09-15T00:15:00.000Z",
    2: "2026-09-22T00:15:00.000Z",
    3: "2026-09-29T00:15:00.000Z",
    4: "2026-10-06T00:15:00.000Z",
    5: "2026-10-13T00:15:00.000Z",
    6: "2026-10-20T00:15:00.000Z",
    7: "2026-10-27T00:15:00.000Z",
    8: "2026-11-03T01:15:00.000Z",
    9: "2026-11-10T01:15:00.000Z",
    10: "2026-11-17T01:15:00.000Z",
    11: "2026-11-24T01:15:00.000Z",
    12: "2026-12-01T01:15:00.000Z",
    13: "2026-12-08T01:15:00.000Z",
    14: "2026-12-15T01:15:00.000Z",
    15: "2026-12-22T01:15:00.000Z",
    16: "2026-12-29T01:15:00.000Z",
    17: "2027-01-05T01:15:00.000Z",
    18: "2027-01-10T05:00:00.000Z",
  },
};

export interface FantasyWeekFinalizationOptions {
  /**
   * Schedule escape hatch for a known unusual week. The supplied kickoff must
   * be an ISO timestamp. It is used only for this calculation and is never
   * persisted as provider data.
   */
  lastScheduledKickoffUtc?: string;
}

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
  second: number;
};

const zonedFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: FANTASY_WEEK_FINALIZATION_TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  weekday: "short",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  hourCycle: "h23",
});

const WEEKDAY_NUMBERS: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function zonedParts(instant: Date): ZonedParts {
  const parts = Object.fromEntries(
    zonedFormatter.formatToParts(instant).map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: WEEKDAY_NUMBERS[parts.weekday] ?? -1,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/**
 * Convert a local wall-clock timestamp to an instant without consulting the
 * host/server timezone. Iterating the Intl-derived offset also handles the
 * CDT/CST transition around the regular-season schedule.
 */
function wallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
): Date {
  const wallClockUtc = Date.UTC(year, month - 1, day, hour, 0, 0);
  let candidate = wallClockUtc;
  for (let iteration = 0; iteration < 4; iteration += 1) {
    const local = zonedParts(new Date(candidate));
    const representedAsUtc = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
    );
    const offset = representedAsUtc - candidate;
    candidate = wallClockUtc - offset;
  }
  return new Date(candidate);
}

function validSeasonAndWeek(
  season: number | string,
  week: number,
): { seasonKey: string; week: number } | null {
  const seasonNumber =
    typeof season === "number"
      ? season
      : typeof season === "string" && season.trim() !== ""
        ? Number(season)
        : Number.NaN;
  if (
    !Number.isInteger(seasonNumber) ||
    seasonNumber < 1900 ||
    !Number.isInteger(week) ||
    week < 1 ||
    week > 18
  ) {
    return null;
  }
  return { seasonKey: String(seasonNumber), week };
}

function nextTuesdayCutoffAfter(kickoff: Date): Date {
  const local = zonedParts(kickoff);
  let daysUntilTuesday =
    (WEEKLY_ROLLOVER_WEEKDAY - local.weekday + 7) % 7;
  if (
    daysUntilTuesday === 0 &&
    (local.hour > WEEKLY_ROLLOVER_HOUR ||
      (local.hour === WEEKLY_ROLLOVER_HOUR &&
        (local.minute > 0 || local.second > 0)))
  ) {
    daysUntilTuesday = 7;
  }
  const regularCutoff = wallClockToUtc(
    local.year,
    local.month,
    local.day + daysUntilTuesday,
    WEEKLY_ROLLOVER_HOUR,
  );
  const scheduleBufferCutoff = new Date(
    kickoff.getTime() + FINALIZATION_SCHEDULE_BUFFER_HOURS * 60 * 60 * 1000,
  );
  // The buffer is deliberately a policy cushion, not an assertion about the
  // actual final whistle. It also protects unusual Tuesday kickoffs without
  // moving ordinary Monday-night games beyond Tuesday 02:00 CT.
  return regularCutoff >= scheduleBufferCutoff
    ? regularCutoff
    : scheduleBufferCutoff;
}

/**
 * Return the instant after which a fantasy week may be treated as finalized.
 *
 * This is a pure, schedule-backed calculation. It returns null for unsupported
 * seasons/weeks rather than inventing a cutoff from a week number alone.
 */
export function getFantasyWeekFinalizationCutoff(
  season: number | string,
  week: number,
  options: FantasyWeekFinalizationOptions = {},
): Date | null {
  const normalized = validSeasonAndWeek(season, week);
  if (!normalized) return null;

  const kickoffText =
    options.lastScheduledKickoffUtc ??
    LAST_SCHEDULED_KICKOFF_UTC[normalized.seasonKey]?.[normalized.week];
  if (!kickoffText) return null;
  const kickoff = new Date(kickoffText);
  if (!Number.isFinite(kickoff.getTime())) return null;
  return nextTuesdayCutoffAfter(kickoff);
}

export function isFantasyWeekFinalized(
  season: number | string,
  week: number,
  now: Date,
): boolean {
  const cutoff = getFantasyWeekFinalizationCutoff(season, week);
  return cutoff !== null && now.getTime() >= cutoff.getTime();
}