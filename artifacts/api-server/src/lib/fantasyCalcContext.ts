import { createHash } from "node:crypto";

/**
 * FantasyCalc's current-values endpoint accepts a deliberately small set of
 * settings. Keep this type closed so a caller cannot accidentally send an
 * undocumented provider option (or a season query parameter, which the
 * provider does not document).
 */
export type FantasyCalcPosition = "QB" | "RB" | "WR" | "TE" | "PICK";
export type FantasyCalcNumQbs = "1" | "2";
export type FantasyCalcNumTeams = "8" | "10" | "12" | "14";
export type FantasyCalcPpr = "0" | "0.5" | "1";
export type FantasyCalcTep = "none" | "te+" | "te++";

export const FANTASY_CALC_CONTEXT_VERSION = "fantasycalc-context-v1" as const;

export interface FantasyCalcContext {
  season: number;
  isDynasty: boolean;
  numQbs: FantasyCalcNumQbs;
  numTeams: FantasyCalcNumTeams;
  ppr: FantasyCalcPpr;
  tep: FantasyCalcTep;
  version: typeof FANTASY_CALC_CONTEXT_VERSION;
  contextKey: string;
}

export type FantasyCalcContextStatus = "SUPPORTED" | "UNSUPPORTED";

export interface FantasyCalcContextResolution {
  context: FantasyCalcContext | null;
  status: FantasyCalcContextStatus;
  reasons: string[];
}

/**
 * This is intentionally a structural input instead of importing the complete
 * overview read model. It keeps the provider boundary usable by focused tests
 * and by callers holding an authorized persisted overview projection.
 */
export interface FantasyCalcOverviewLike {
  league?: {
    season?: unknown;
    settings?: FantasyCalcPersistedSettingsLike;
  };
  season?: unknown;
  settings?: FantasyCalcPersistedSettingsLike;
}

export interface FantasyCalcPersistedSettingsLike {
  pprValue?: unknown;
  teamCount?: unknown;
  qbSlots?: unknown;
  superflex?: unknown;
  values?: unknown;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ownValue(record: UnknownRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(record, key)) return record[key];
  }
  return undefined;
}

function nestedRecord(
  record: UnknownRecord,
  keys: readonly string[],
): UnknownRecord | null {
  const value = ownValue(record, keys);
  return isRecord(value) ? value : null;
}

function finiteInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

function explicitBoolean(
  settings: FantasyCalcPersistedSettingsLike,
  values: UnknownRecord,
  reasons: string[],
): boolean | null {
  const settingRecord = settings as UnknownRecord;
  const booleanCandidates: unknown[] = [
    ownValue(settingRecord, ["isDynasty", "dynasty"]),
    ownValue(values, ["isDynasty", "dynasty"]),
    ownValue(nestedRecord(values, ["leagueSettings", "league", "settings"]) ?? {}, [
      "isDynasty",
      "dynasty",
    ]),
  ];
  const observations: boolean[] = booleanCandidates.filter(
    (candidate): candidate is boolean => typeof candidate === "boolean",
  );

  // Sleeper's persisted raw settings use type=0 for redraft, type=1 for
  // keeper, and type=2 for dynasty. Keep this translation local to the
  // provider shape; unknown numeric modes are never guessed.
  const rawModeCandidates: unknown[] = [
    ownValue(values, ["type"]),
    ownValue(nestedRecord(values, ["settings", "leagueSettings", "league"]) ?? {}, [
      "type",
    ]),
    ownValue(settingRecord, ["type"]),
  ];
  for (const candidate of rawModeCandidates) {
    if (candidate === undefined) continue;
    if (candidate === 0 || candidate === 2) {
      observations.push(candidate === 2);
      continue;
    }
    if (candidate === 1) {
      reasons.push(
        "Sleeper keeper leagues are not supported by the FantasyCalc dynasty/redraft request switch.",
      );
      continue;
    }
    if (typeof candidate === "string") {
      const normalized = candidate.trim().toLowerCase();
      if (normalized === "redraft") {
        observations.push(false);
        continue;
      }
      if (normalized === "dynasty") {
        observations.push(true);
        continue;
      }
      if (normalized === "keeper") {
        reasons.push(
          "Sleeper keeper leagues are not supported by the FantasyCalc dynasty/redraft request switch.",
        );
        continue;
      }
    }
    reasons.push("Persisted league mode is unknown and cannot be safely mapped.");
  }

  const modeCandidates = [
    ...booleanCandidates,
    ownValue(values, ["mode", "format", "leagueType"]),
    ownValue(nestedRecord(values, ["settings", "leagueSettings", "league"]) ?? {}, [
      "mode",
      "format",
      "leagueType",
    ]),
  ];
  const mode = modeCandidates.find(
    (candidate): candidate is string =>
      typeof candidate === "string" && candidate.trim().length > 0,
  );
  for (const candidate of modeCandidates) {
    if (typeof candidate !== "string" || candidate.trim().length === 0) continue;
    const normalized = candidate.trim().toLowerCase();
    if (normalized === "dynasty") observations.push(true);
    else if (normalized === "redraft" || normalized === "redraft league") {
      observations.push(false);
    } else if (normalized === "keeper") {
      reasons.push(
        "Sleeper keeper leagues are not supported by the FantasyCalc dynasty/redraft request switch.",
      );
    } else if (candidate === mode) {
      reasons.push("Persisted league mode is unknown and cannot be safely mapped.");
    }
  }
  if (observations.length === 0) return null;
  if (observations.some((observation) => observation !== observations[0])) {
    reasons.push("Persisted dynasty/redraft settings conflict.");
    return null;
  }
  return observations[0]!;
}

function persistedRosterPositions(values: UnknownRecord): {
  positions: string[] | null;
  malformed: boolean;
} {
  const candidates: unknown[] = [
    ownValue(values, ["rosterPositions", "roster_positions"]),
    ownValue(nestedRecord(values, ["leagueSettings", "league", "settings"]) ?? {}, [
      "rosterPositions",
      "roster_positions",
    ]),
  ];
  const present = candidates.filter((value) => value !== undefined);
  if (present.length === 0) return { positions: null, malformed: false };
  const parsed: string[][] = [];
  for (const candidate of present) {
    if (
      !Array.isArray(candidate) ||
      !candidate.every(
        (position) => typeof position === "string" && position.trim().length > 0,
      )
    ) {
      return { positions: null, malformed: true };
    }
    parsed.push(candidate.map((position) => position.trim().toUpperCase()));
  }
  const canonical = JSON.stringify(parsed[0]);
  if (parsed.some((positions) => JSON.stringify(positions) !== canonical)) {
    return { positions: null, malformed: true };
  }
  return { positions: parsed[0]!, malformed: false };
}

function deriveNumQbs(
  settings: FantasyCalcPersistedSettingsLike,
  values: UnknownRecord,
  reasons: string[],
): FantasyCalcNumQbs | null {
  const roster = persistedRosterPositions(values);
  if (roster.malformed) {
    reasons.push("Persisted roster positions are malformed.");
    return null;
  }

  const normalizedQbSlots = finiteInteger(settings.qbSlots);
  const normalizedSuperflex =
    typeof settings.superflex === "boolean" ? settings.superflex : null;

  if (roster.positions !== null) {
    const qbCount = roster.positions.filter((position) => position === "QB").length;
    const superflexCount = roster.positions.filter((position) =>
      position === "SUPER_FLEX" || position === "SUPERFLEX" || position === "SF",
    ).length;
    if (normalizedQbSlots !== null && normalizedQbSlots !== qbCount) {
      reasons.push("Persisted QB slot count conflicts with raw roster positions.");
      return null;
    }
    if (
      normalizedSuperflex !== null &&
      normalizedSuperflex !== (superflexCount > 0)
    ) {
      reasons.push("Persisted superflex flag conflicts with raw roster positions.");
      return null;
    }
    const totalQbSlots = qbCount + superflexCount;
    if (totalQbSlots !== 1 && totalQbSlots !== 2) {
      reasons.push(
        "FantasyCalc supports only one or two persisted QB/SF starting slots.",
      );
      return null;
    }
    return String(totalQbSlots) as FantasyCalcNumQbs;
  }

  if (normalizedQbSlots === null) {
    reasons.push("Persisted QB slot count is unavailable.");
    return null;
  }
  if (normalizedSuperflex === true) {
    // A boolean says that a superflex exists, but not how many QB/SF
    // opportunities the raw roster has. Do not silently assume one.
    reasons.push(
      "Raw roster positions are required to resolve the persisted superflex slot count.",
    );
    return null;
  }
  if (normalizedSuperflex === null) {
    reasons.push("Persisted superflex setting is unavailable.");
    return null;
  }
  if (normalizedQbSlots !== 1 && normalizedQbSlots !== 2) {
    reasons.push(
      "FantasyCalc supports only one or two persisted QB starting slots.",
    );
    return null;
  }
  return String(normalizedQbSlots) as FantasyCalcNumQbs;
}

function deriveTep(
  settings: FantasyCalcPersistedSettingsLike,
  values: UnknownRecord,
  reasons: string[],
): FantasyCalcTep | null {
  const settingRecord = settings as UnknownRecord;
  const scoringCandidates: UnknownRecord[] = [];
  for (const candidate of [
    ownValue(values, ["scoringSettings"]),
    ownValue(values, ["scoring_settings"]),
  ]) {
    if (candidate !== undefined) {
      if (!isRecord(candidate)) {
        reasons.push("Persisted raw scoring settings are malformed.");
        return null;
      }
      scoringCandidates.push(candidate);
    }
  }
  if (scoringCandidates.length > 1) {
    const first = JSON.stringify(scoringCandidates[0]);
    if (scoringCandidates.some((candidate) => JSON.stringify(candidate) !== first)) {
      reasons.push("Persisted raw scoring settings conflict.");
      return null;
    }
  }
  const scoringSettings = scoringCandidates[0] ?? null;
  const nestedSettings =
    nestedRecord(values, ["leagueSettings", "league", "settings"]) ?? null;
  const explicitCandidates: unknown[] = [
    ownValue(settingRecord, [
      "tep",
      "tePremium",
      "te_premium",
      "tePremiumType",
      "tightEndPremium",
      "tightEndPremiumType",
    ]),
    ownValue(values, [
      "tep",
      "tePremium",
      "te_premium",
      "tePremiumType",
      "tightEndPremium",
      "tightEndPremiumType",
    ]),
    ownValue(nestedSettings ?? {}, [
      "tep",
      "tePremium",
      "te_premium",
      "tePremiumType",
      "tightEndPremium",
      "tightEndPremiumType",
    ]),
  ];
  const presentExplicit = explicitCandidates.filter((candidate) => candidate !== undefined);
  const explicitKinds = presentExplicit.map((explicit) => {
    if (explicit === false || explicit === 0) return "none" as const;
    if (typeof explicit === "string") {
      const normalized = explicit.trim().toLowerCase();
      if (
        normalized === "none" ||
        normalized === "zero" ||
        normalized === "off" ||
        normalized === "false" ||
        normalized === "standard" ||
        normalized === "0"
      ) {
        return "none" as const;
      }
      if (normalized === "te+" || normalized === "te++") {
        return normalized as "te+" | "te++";
      }
    }
    if (
      (typeof explicit === "number" && Number.isFinite(explicit) && explicit > 0) ||
      explicit === true
    ) {
      return "nonzero" as const;
    }
    return "invalid" as const;
  });
  if (explicitKinds.some((kind) => kind === "invalid")) {
    reasons.push("Persisted TE premium value is invalid.");
    return null;
  }
  if (new Set(explicitKinds).size > 1) {
    reasons.push("Persisted TE premium settings conflict.");
    return null;
  }
  const explicitKind = explicitKinds[0];
  if (explicitKind === "te+" || explicitKind === "te++") {
    reasons.push(
      `FantasyCalc ${explicitKind} TE premium mapping is not established by official documentation.`,
    );
    return null;
  }
  if (explicitKind === "nonzero") {
    reasons.push(
      "Nonzero TE premium is explicitly persisted, but its FantasyCalc mapping is not established.",
    );
    return null;
  }

  // Sleeper's bonus_rec_te is an additional TE reception bonus, rather than
  // the complete reception score. Never infer TE premium from rec_te equality.
  // Sleeper's omitted numeric bonus fields have provider-default value zero;
  // therefore a real persisted Sleeper scoringSettings object with no
  // bonus_rec_te is the documented no-premium case.
  const bonusCandidates = [
    ownValue(scoringSettings ?? {}, ["bonus_rec_te"]),
    ownValue(scoringSettings ?? {}, ["bonusRecTe"]),
  ].filter((candidate) => candidate !== undefined);
  if (bonusCandidates.length > 1 && bonusCandidates[0] !== bonusCandidates[1]) {
    reasons.push("Persisted TE bonus scoring settings conflict.");
    return null;
  }
  const bonus = bonusCandidates[0];
  if (bonus !== undefined) {
    if (typeof bonus !== "number" || !Number.isFinite(bonus) || bonus < 0) {
      reasons.push("Persisted TE bonus scoring is malformed.");
      return null;
    }
    if (bonus > 0) {
      reasons.push(
        "Nonzero persisted TE bonus scoring has no official FantasyCalc te+/te++ mapping.",
      );
      return null;
    }
    return explicitKind === "none" || explicitKind === undefined ? "none" : null;
  }
  if (scoringSettings !== null) {
    return explicitKind === "none" || explicitKind === undefined ? "none" : null;
  }
  if (explicitKind === "none") return "none";
  reasons.push(
    "Persisted TE premium must be explicit or come from Sleeper scoringSettings; a missing value is not assumed.",
  );
  return null;
}

function seasonFromOverview(overview: FantasyCalcOverviewLike): number | null {
  const season = overview.league?.season ?? overview.season;
  if (typeof season === "number" && Number.isSafeInteger(season) && season > 0) {
    return season;
  }
  if (typeof season === "string" && /^\d{4}$/.test(season.trim())) {
    const parsed = Number(season);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function contextKey(input: Omit<FantasyCalcContext, "contextKey">): string {
  const canonical = JSON.stringify([
    input.version,
    input.season,
    input.isDynasty,
    input.numQbs,
    input.numTeams,
    input.ppr,
    input.tep,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * Resolve only the persisted settings needed by the documented
 * /values/current request. Missing or ambiguous settings fail closed.
 */
export function resolveFantasyCalcContext(
  overview: FantasyCalcOverviewLike,
): FantasyCalcContextResolution {
  const reasons: string[] = [];
  const season = seasonFromOverview(overview);
  if (season === null) reasons.push("Persisted league season is unavailable or invalid.");

  const settings = overview.league?.settings ?? overview.settings;
  if (!settings || typeof settings !== "object") {
    return {
      context: null,
      status: "UNSUPPORTED",
      reasons: [...reasons, "Persisted league settings are unavailable."],
    };
  }
  const values = isRecord(settings.values) ? settings.values : {};

  const dynasty = explicitBoolean(settings, values, reasons);
  if (dynasty === null) {
    reasons.push(
      "Persisted dynasty mode is unavailable; numeric/provider mode codes are not guessed.",
    );
  }

  const teamCount = finiteInteger(settings.teamCount);
  if (teamCount === null || ![8, 10, 12, 14].includes(teamCount)) {
    reasons.push("Persisted league size must be one of 8, 10, 12, or 14 teams.");
  }
  const rawTeamCounts = [
    ownValue(values, ["total_rosters", "totalRosters"]),
    ownValue(nestedRecord(values, ["settings", "leagueSettings", "league"]) ?? {}, [
      "total_rosters",
      "totalRosters",
    ]),
  ].filter((candidate) => candidate !== undefined);
  for (const rawTeamCount of rawTeamCounts) {
    if (
      typeof rawTeamCount !== "number" ||
      !Number.isSafeInteger(rawTeamCount) ||
      (teamCount !== null && rawTeamCount !== teamCount)
    ) {
      reasons.push("Persisted normalized and raw league sizes conflict.");
      break;
    }
  }

  const pprValue = settings.pprValue;
  if (
    typeof pprValue !== "number" ||
    !Number.isFinite(pprValue) ||
    ![0, 0.5, 1].includes(pprValue)
  ) {
    reasons.push("Persisted PPR must be exactly 0, 0.5, or 1.");
  }
  const rawScoringCandidates = [
    ownValue(values, ["scoringSettings"]),
    ownValue(values, ["scoring_settings"]),
  ].filter((candidate): candidate is UnknownRecord => isRecord(candidate));
  const rawPprCandidates = rawScoringCandidates
    .map((scoring) => ownValue(scoring, ["rec"]))
    .filter((candidate) => candidate !== undefined);
  if (
    rawPprCandidates.some(
      (candidate) =>
        typeof candidate !== "number" ||
        !Number.isFinite(candidate) ||
        (typeof pprValue === "number" &&
          Number.isFinite(pprValue) &&
          candidate !== pprValue),
    ) ||
    (rawPprCandidates.length > 1 && rawPprCandidates[0] !== rawPprCandidates[1])
  ) {
    reasons.push("Persisted normalized and raw PPR settings conflict.");
  }

  const numQbs = deriveNumQbs(settings, values, reasons);
  const tep = deriveTep(settings, values, reasons);

  if (
    season === null ||
    dynasty === null ||
    teamCount === null ||
    ![8, 10, 12, 14].includes(teamCount) ||
    typeof pprValue !== "number" ||
    !Number.isFinite(pprValue) ||
    ![0, 0.5, 1].includes(pprValue) ||
    numQbs === null ||
    tep === null
  ) {
    return { context: null, status: "UNSUPPORTED", reasons };
  }

  const ppr = String(pprValue) as FantasyCalcPpr;
  const numTeams = String(teamCount) as FantasyCalcNumTeams;
  const withoutKey = {
    season,
    isDynasty: dynasty,
    numQbs,
    numTeams,
    ppr,
    tep,
    version: FANTASY_CALC_CONTEXT_VERSION,
  };
  return {
    context: {
      ...withoutKey,
      contextKey: contextKey(withoutKey),
    },
    status: "SUPPORTED",
    reasons: [],
  };
}
