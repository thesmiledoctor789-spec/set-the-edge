/**
 * Canonical material-settings fingerprinting for Sleeper synchronization.
 *
 * This deliberately accepts both the Phase 3 stored values shape and the
 * current provider facts shape. Cosmetic identity fields and transient
 * bookkeeping are excluded before the returned material object is hashed.
 */

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeJson(value: unknown): Record<string, unknown> {
  return isObject(value) ? value : {};
}

function materialProviderConfiguration(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(materialProviderConfiguration);
  if (!isObject(value)) return value;
  const transientOrCosmetic =
    /^(?:leg|last_scored_leg|last_scored_week|last_scored_at|updated_at|created_at|captured_at|timestamp|status|name|league_id|season|avatar|logo|image)$/i;
  return Object.keys(value)
    .filter((key) => !transientOrCosmetic.test(key))
    .sort()
    .reduce<Record<string, unknown>>((result, key) => {
      result[key] = materialProviderConfiguration(value[key]);
      return result;
    }, {});
}

function providerSettingsMaterial(values: Record<string, unknown>): unknown {
  const normalizedKeys = new Set([
    "scoringFormat",
    "pprValue",
    "teamCount",
    "qbSlots",
    "rbSlots",
    "wrSlots",
    "teSlots",
    "flexSlots",
    "superflex",
    "kSlots",
    "defSlots",
    "benchSpots",
    "rosterPositions",
    "scoringSettings",
    "providerSettings",
    "settings",
  ]);
  const direct = Object.keys(values)
    .filter((key) => !normalizedKeys.has(key))
    .reduce<Record<string, unknown>>((result, key) => {
      result[key] = values[key];
      return result;
    }, {});
  return {
    direct: materialProviderConfiguration(direct),
    nested: materialProviderConfiguration(values.settings ?? values.providerSettings ?? {}),
  };
}

export interface MaterialSettingsInput {
  scoringFormat: string;
  pprValue: number | null;
  teamCount: number;
  qbSlots: number;
  rbSlots: number;
  wrSlots: number;
  teSlots: number;
  flexSlots: number;
  superflex: boolean;
  kSlots: number;
  defSlots: number;
  benchSpots: number;
  values: Record<string, unknown>;
}

export function settingsMaterial(settings: MaterialSettingsInput): Record<string, unknown> {
  const values = safeJson(settings.values);
  return {
    scoringFormat: settings.scoringFormat,
    pprValue: settings.pprValue,
    teamCount: settings.teamCount,
    qbSlots: settings.qbSlots,
    rbSlots: settings.rbSlots,
    wrSlots: settings.wrSlots,
    teSlots: settings.teSlots,
    flexSlots: settings.flexSlots,
    superflex: settings.superflex,
    kSlots: settings.kSlots,
    defSlots: settings.defSlots,
    benchSpots: settings.benchSpots,
    rosterPositions: values.rosterPositions ?? values.roster_positions ?? null,
    scoringSettings: values.scoringSettings ?? values.scoring_settings ?? null,
    providerSettings: providerSettingsMaterial(values),
  };
}