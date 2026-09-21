import { createHash } from "node:crypto";

export const MARKET_VALUE_CONTEXT_VERSION = "market-value-context-v2" as const;
export const STATS_GUY_FORMATS = [
  "sf_dynasty",
  "non_sf_dynasty",
  "sf_redraft",
  "non_sf_redraft",
] as const;
export type StatsGuyFormat = (typeof STATS_GUY_FORMATS)[number];

export interface MarketValueContext {
  season: number;
  isDynasty: boolean;
  /** Persisted descriptive setting; never sent to Stats Guy. */
  numQbs: number;
  /** Persisted descriptive setting; never sent to Stats Guy. */
  numTeams: number;
  /** Persisted descriptive setting; never sent to Stats Guy. */
  ppr: number;
  /** League-relative premium; never sent to or applied to raw Stats Guy values. */
  tep: number;
  format: StatsGuyFormat;
  version: typeof MARKET_VALUE_CONTEXT_VERSION;
  contextKey: string;
}

export interface MarketValueContextResolution {
  context: MarketValueContext | null;
  status: "SUPPORTED" | "UNSUPPORTED";
  reasons: string[];
}

export interface MarketValueOverviewLike {
  league?: { season?: unknown; settings?: MarketValuePersistedSettingsLike };
  season?: unknown;
  settings?: MarketValuePersistedSettingsLike;
}

export interface MarketValuePersistedSettingsLike {
  pprValue?: unknown;
  teamCount?: unknown;
  qbSlots?: unknown;
  superflex?: unknown;
  values?: unknown;
}

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as RecordValue
    : null;
}

function own(source: RecordValue, names: readonly string[]): unknown {
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(source, name)) return source[name];
  }
  return undefined;
}

function integer(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function seasonOf(overview: MarketValueOverviewLike): number | null {
  const value = overview.league?.season ?? overview.season;
  if (integer(value) !== null && integer(value)! > 0) return integer(value);
  if (typeof value === "string" && /^\d{4}$/.test(value.trim())) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function mode(
  settings: MarketValuePersistedSettingsLike,
  values: RecordValue,
  reasons: string[],
): boolean | null {
  const source = settings as RecordValue;
  const nested = record(own(values, ["settings", "leagueSettings", "league"])) ?? {};
  const candidates = [
    own(source, ["isDynasty", "dynasty"]),
    own(values, ["isDynasty", "dynasty", "mode", "format", "leagueType", "type"]),
    own(nested, ["isDynasty", "dynasty", "mode", "format", "leagueType", "type"]),
  ].filter((value) => value !== undefined);
  // Keeper horizons do not change the provider lens, even when dynasty flags
  // are also present in persisted keeper settings.
  if ([source, values, nested].some((item) =>
    ["mode", "format", "leagueType", "type"].some((key) =>
      item[key] === 1 || item[key] === "keeper",
    ),
  )) return false;
  const parsed: boolean[] = [];
  for (const candidate of candidates) {
    if (typeof candidate === "boolean") parsed.push(candidate);
    else if (candidate === 0 || candidate === "redraft" || candidate === "redraft league") parsed.push(false);
    else if (candidate === 2 || candidate === "dynasty") parsed.push(true);
    else {
      reasons.push("Persisted league mode is unknown and cannot be safely mapped.");
    }
  }
  if (parsed.length === 0) return null;
  if (parsed.some((value) => value !== parsed[0])) {
    reasons.push("Persisted dynasty/redraft settings conflict.");
    return null;
  }
  return parsed[0]!;
}

function rosterPositions(values: RecordValue, reasons: string[]): string[] | null {
  const raw = own(values, ["rosterPositions", "roster_positions"]);
  if (raw === undefined) {
    reasons.push("Raw roster positions are required to resolve the QB configuration.");
    return null;
  }
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === "string" && item.trim())) {
    reasons.push("Persisted roster positions are malformed.");
    return null;
  }
  return raw.map((item) => item.trim().toUpperCase());
}

function resolveFormat(
  settings: MarketValuePersistedSettingsLike,
  values: RecordValue,
  dynasty: boolean | null,
  reasons: string[],
): { format: StatsGuyFormat; numQbs: number } | null {
  const positions = rosterPositions(values, reasons);
  const qbSlots = integer(settings.qbSlots);
  const superflex = typeof settings.superflex === "boolean" ? settings.superflex : null;
  if (!positions || dynasty === null || qbSlots === null || superflex === null) {
    if (qbSlots === null) reasons.push("Persisted QB slot count is unavailable.");
    if (superflex === null) reasons.push("Persisted superflex setting is unavailable.");
    return null;
  }
  const qbCount = positions.filter((position) => position === "QB").length;
  const sfCount = positions.filter((position) =>
    position === "SUPER_FLEX" || position === "SUPERFLEX" || position === "SF",
  ).length;
  if (positions.some((position) =>
    position === "OP" || position === "Q/R/W/T" || position === "Q_R_W_T",
  )) {
    reasons.push(
      "Stats Guy's 1QB/superflex formats cannot safely represent persisted alternate QB-eligible roster slots.",
    );
    return null;
  }
  if (qbSlots !== qbCount || superflex !== (sfCount === 1)) {
    reasons.push("Persisted QB/superflex settings conflict with raw roster positions.");
    return null;
  }
  // Stats Guy distinguishes one QB from superflex, not arbitrary QB-slot counts.
  if (qbCount !== 1 || sfCount > 1) {
    reasons.push("Stats Guy supports only a persisted 1QB or one-QB-plus-one-superflex configuration.");
    return null;
  }
  const prefix = sfCount === 1 ? "sf" : "non_sf";
  return {
    numQbs: qbCount + sfCount,
    format: `${prefix}_${dynasty ? "dynasty" : "redraft"}` as StatsGuyFormat,
  };
}

function resolveTep(
  settings: MarketValuePersistedSettingsLike,
  values: RecordValue,
  reasons: string[],
): number | null {
  const source = settings as RecordValue;
  const nested = record(own(values, ["settings", "leagueSettings", "league"])) ?? {};
  const explicit = [
    own(source, ["tep", "tePremium", "te_premium", "tightEndPremium"]),
    own(values, ["tep", "tePremium", "te_premium", "tightEndPremium"]),
    own(nested, ["tep", "tePremium", "te_premium", "tightEndPremium"]),
  ].filter((value) => value !== undefined);
  const scoring = record(own(values, ["scoringSettings", "scoring_settings"]));
  const bonus = scoring ? own(scoring, ["bonus_rec_te", "bonusRecTe"]) : undefined;
  const isZero = (value: unknown) =>
    value === false || value === 0 ||
    (typeof value === "string" && ["0", "none", "off", "false", "standard", "zero"].includes(value.trim().toLowerCase()));
  const premiums = [...explicit, ...(bonus === undefined ? [] : [bonus])].map((value) =>
    isZero(value) ? 0 : typeof value === "string" && value.trim() ? Number(value) : finite(value),
  );
  if (premiums.some((value) => value === null || !Number.isFinite(value) || value < 0)) {
    reasons.push("Persisted TE premium is invalid.");
    return null;
  }
  // A persisted Sleeper scoring settings object means omitted bonus_rec_te is zero.
  if (explicit.length === 0 && !scoring) {
    reasons.push("Persisted TE premium must be explicit or come from Sleeper scoring settings.");
    return null;
  }
  return Math.max(0, ...(premiums as number[]));
}

function contextKey(input: Omit<MarketValueContext, "contextKey">): string {
  return createHash("sha256").update(JSON.stringify([
    input.version, input.season, input.isDynasty, input.numQbs, input.numTeams,
    input.ppr, input.tep, input.format,
  ])).digest("hex");
}

/** Maps only authoritative persisted settings to a documented Stats Guy format. */
export function resolveMarketValueContext(
  overview: MarketValueOverviewLike,
): MarketValueContextResolution {
  const reasons: string[] = [];
  const season = seasonOf(overview);
  if (season === null) reasons.push("Persisted league season is unavailable or invalid.");
  const settings = overview.league?.settings ?? overview.settings;
  if (!settings || typeof settings !== "object") {
    return { context: null, status: "UNSUPPORTED", reasons: [...reasons, "Persisted league settings are unavailable."] };
  }
  const values = record(settings.values) ?? {};
  const dynasty = mode(settings, values, reasons);
  if (dynasty === null) reasons.push("Persisted dynasty/redraft mode is unavailable; it is not guessed.");
  const numTeams = integer(settings.teamCount);
  if (numTeams === null || numTeams <= 0) reasons.push("Persisted league size is unavailable or invalid.");
  const rawTeamCount = own(values, ["total_rosters", "totalRosters"]);
  if (
    rawTeamCount !== undefined &&
    (integer(rawTeamCount) === null || rawTeamCount !== numTeams)
  ) {
    reasons.push("Persisted normalized and raw league sizes conflict.");
  }
  const ppr = finite(settings.pprValue);
  if (ppr === null) reasons.push("Persisted PPR is unavailable or invalid.");
  const scoring = record(own(values, ["scoringSettings", "scoring_settings"]));
  const rawPpr = scoring ? own(scoring, ["rec"]) : undefined;
  if (
    rawPpr !== undefined &&
    (finite(rawPpr) === null || ppr === null || finite(rawPpr) !== ppr)
  ) {
    reasons.push("Persisted normalized and raw PPR settings conflict.");
  }
  const resolved = resolveFormat(settings, values, dynasty, reasons);
  const tep = resolveTep(settings, values, reasons);
  if (reasons.length > 0 || season === null || dynasty === null || numTeams === null || numTeams <= 0 || ppr === null || !resolved || tep === null) {
    return { context: null, status: "UNSUPPORTED", reasons };
  }
  const base = {
    season, isDynasty: dynasty, numQbs: resolved.numQbs, numTeams, ppr, tep,
    format: resolved.format, version: MARKET_VALUE_CONTEXT_VERSION,
  };
  return { context: { ...base, contextKey: contextKey(base) }, status: "SUPPORTED", reasons: [] };
}