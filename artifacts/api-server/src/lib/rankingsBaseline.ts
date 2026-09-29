import { adaptPersistedMarketValueRows, type PersistedMarketValueRow } from "./marketValues";
import { MARKET_VALUE_CONTEXT_VERSION } from "./marketValueContext";

export type RankingMode = "DRAFT" | "REST_OF_SEASON" | "WEEKLY";
export type RankingScoringFormat = "PPR" | "HALF_PPR" | "STANDARD";
export interface RankingsQuery {
  mode: RankingMode;
  scoringFormat: RankingScoringFormat;
  season: number;
  week: number | null;
}
export interface RankingSnapshot {
  id: string;
  provider: string;
  provider_version: string;
  season: number;
  context: unknown;
  retrieved_at: Date | string | null;
  last_observed_at: Date | string | null;
}
export interface RankingCanonicalPlayer {
  id: string;
  display_name: string;
  position: string | null;
  nfl_team: string | null;
  is_active: boolean;
}
export interface RankingProviderRow extends PersistedMarketValueRow {
  provider_player_id?: string | null;
}
export interface RankingIdentity {
  provider_player_id: string;
  canonical_player_id: string;
}
export interface RankingPlayer {
  rank: number;
  canonicalPlayerId: string;
  playerName: string;
  position: string;
  team: string | null;
  marketValue: number | null;
  baselineValue: number;
  valueStatus: "PROVIDER_VALUE" | "MISSING_AS_ZERO";
  source: "statsguy";
  sourceAsOf: string | null;
}
export const rankingRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};

/** Invalid timestamps remain unknown, never substituted with retrieval time. */
export function rankingTimestamp(value: unknown): string | null {
  if (!(value instanceof Date) && (typeof value !== "string" || !value.trim())) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
const compareId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export function selectRankingSnapshot(snapshots: readonly RankingSnapshot[], season: number): RankingSnapshot | null {
  return snapshots.filter(snapshot => {
    const context = rankingRecord(snapshot.context);
    return snapshot.provider === "statsguy" &&
      (snapshot.provider_version === MARKET_VALUE_CONTEXT_VERSION && context.version === MARKET_VALUE_CONTEXT_VERSION ||
        snapshot.provider_version === "statsguy-global-v1" && context.version === "statsguy-global-v1") &&
      snapshot.season === season && context.season === season &&
      context.format === "non_sf_redraft" && context.isDynasty === false;
  }).sort((a, b) => {
    const aTime = rankingTimestamp(rankingRecord(a.context).providerValueAsOf);
    const bTime = rankingTimestamp(rankingRecord(b.context).providerValueAsOf);
    if (aTime !== bTime) {
      if (!aTime) return 1;
      if (!bTime) return -1;
      return Date.parse(bTime) - Date.parse(aTime);
    }
    return compareId(a.id, b.id);
  })[0] ?? null;
}

export function parseRankingsQuery(query: Record<string, unknown>, now = new Date()): RankingsQuery {
  const allowed = new Set(["mode", "scoringFormat", "season", "week"]);
  if (Object.keys(query).some(key => !allowed.has(key))) throw new Error("Unsupported rankings query parameter.");
  const mode = query.mode ?? "DRAFT";
  const scoringFormat = query.scoringFormat ?? "PPR";
  if (typeof mode !== "string" || !["DRAFT", "REST_OF_SEASON", "WEEKLY"].includes(mode)) throw new Error("mode must be DRAFT, REST_OF_SEASON, or WEEKLY.");
  if (typeof scoringFormat !== "string" || !["PPR", "HALF_PPR", "STANDARD"].includes(scoringFormat)) throw new Error("scoringFormat must be PPR, HALF_PPR, or STANDARD.");
  const season = query.season ?? String(now.getUTCFullYear());
  if (typeof season !== "string" || !/^[1-9]\d{3}$/.test(season)) throw new Error("season must be a four-digit year.");
  let week: number | null = null;
  if (mode === "WEEKLY") {
    if (typeof query.week !== "string" || !/^(?:[1-9]|1[0-8])$/.test(query.week)) throw new Error("WEEKLY requires week from 1 through 18.");
    week = Number(query.week);
  } else if (query.week !== undefined) throw new Error("week is only supported for WEEKLY mode.");
  return { mode: mode as RankingMode, scoringFormat: scoringFormat as RankingScoringFormat, season: Number(season), week };
}

export function buildRankingsBaseline(input: {
  query: RankingsQuery;
  snapshot: RankingSnapshot | null;
  canonicalPlayers: readonly RankingCanonicalPlayer[];
  rows: readonly RankingProviderRow[];
  identities?: readonly RankingIdentity[];
  now?: Date;
}) {
  const diagnostics = { excludedInactive: 0, excludedUnsupportedPosition: 0, excludedInvalid: 0, excludedIdentity: 0, missingAsZero: 0 };
  const warnings = ["Seed-only baseline: all ranking modes and scoring formats use the same Stats Guy non_sf_redraft values. No weekly/ROS methodology or scoring adjustments are applied."];
  const players: RankingPlayer[] = [];
  const snapshot = input.snapshot && selectRankingSnapshot([input.snapshot], input.query.season);
  if (!snapshot) return { status: "NOT_READY" as const, ...input.query, baseline: null, players, diagnostics, warnings: [...warnings, "No compatible persisted Stats Guy snapshot is available. Missing snapshot does not imply zero values."] };
  const sourceAsOf = rankingTimestamp(rankingRecord(snapshot.context).providerValueAsOf);
  const now = (input.now ?? new Date()).getTime();
  const isStale = !sourceAsOf || now - Date.parse(sourceAsOf) > 48 * 60 * 60 * 1000 || Date.parse(sourceAsOf) > now;
  if (isStale) warnings.push("Provider value timestamp is missing, invalid, future-dated, or older than 48 hours. Redraft values may freeze in the offseason; this is not evidence of a provider request failure.");
  const adapted = adaptPersistedMarketValueRows(input.rows, { tep: 0 });
  const identityBlocked = new Set(adapted.ambiguousCanonicalIds);
  const canonicalIds = new Set(input.canonicalPlayers.map(player => player.id));
  const mappings = new Map<string, Set<string>>();
  const canonicalMappings = new Map<string, Set<string>>();
  for (const identity of input.identities ?? []) {
    const ids = mappings.get(identity.provider_player_id) ?? new Set<string>();
    ids.add(identity.canonical_player_id);
    mappings.set(identity.provider_player_id, ids);
    const providerIds = canonicalMappings.get(identity.canonical_player_id) ?? new Set<string>();
    providerIds.add(identity.provider_player_id);
    canonicalMappings.set(identity.canonical_player_id, providerIds);
  }
  // A canonical player is eligible only when one active Sleeper identity points
  // uniquely back to it. Provider value absence remains a valid calculation-layer
  // zero after identity has been established.
  for (const player of input.canonicalPlayers) {
    const providerIds = canonicalMappings.get(player.id);
    if (providerIds?.size !== 1) {
      identityBlocked.add(player.id);
      continue;
    }
    const providerId = [...providerIds][0];
    const candidates = mappings.get(providerId);
    if (candidates?.size !== 1 || !candidates.has(player.id)) identityBlocked.add(player.id);
  }
  for (const row of input.rows) {
    const id = row.canonical_player_id?.trim();
    const mapped = row.provider_player_id ? mappings.get(row.provider_player_id) : undefined;
    const conflict = input.identities !== undefined &&
      (!mapped || mapped.size !== 1 || !id || !mapped.has(id));
    if (row.resolution_status !== "RESOLVED" || !id || !canonicalIds.has(id) || conflict) {
      if (id && canonicalIds.has(id)) identityBlocked.add(id);
      if (conflict && mapped) for (const candidate of mapped) identityBlocked.add(candidate);
      // Orphan evidence has no canonical person to exclude/count; report each row.
      if (!id || !canonicalIds.has(id)) {
        const ambiguousId = rankingRecord(row.resolution_metadata).ambiguousCanonicalPlayerId;
        if (!(typeof ambiguousId === "string" && canonicalIds.has(ambiguousId.trim())) &&
          !(conflict && mapped && [...mapped].some(candidate => canonicalIds.has(candidate)))) diagnostics.excludedIdentity++;
      }
    }
  }
  const counts = new Map<string, number>();
  for (const player of input.canonicalPlayers) counts.set(player.id, (counts.get(player.id) ?? 0) + 1);
  const visited = new Set<string>();
  for (const player of input.canonicalPlayers) {
    if (visited.has(player.id)) continue;
    visited.add(player.id);
    if (!player.is_active) { diagnostics.excludedInactive++; continue; }
    if (!player.position || !["QB", "RB", "WR", "TE"].includes(player.position)) { diagnostics.excludedUnsupportedPosition++; continue; }
    if (!player.id.trim() || counts.get(player.id)! > 1 || identityBlocked.has(player.id)) { diagnostics.excludedIdentity++; continue; }
    if (adapted.invalidCanonicalIds.has(player.id)) { diagnostics.excludedInvalid++; continue; }
    const marketValue = adapted.providerValues.get(player.id) ?? null;
    if (marketValue === null) diagnostics.missingAsZero++;
    players.push({
      rank: 0, canonicalPlayerId: player.id, playerName: player.display_name,
      position: player.position, team: player.nfl_team,
      marketValue, baselineValue: marketValue ?? 0,
      valueStatus: marketValue === null ? "MISSING_AS_ZERO" : "PROVIDER_VALUE",
      source: "statsguy", sourceAsOf,
    });
  }
  players.sort((a, b) => b.baselineValue - a.baselineValue || compareId(a.canonicalPlayerId, b.canonicalPlayerId));
  players.forEach((player, index) => { player.rank = index + 1; });
  if (diagnostics.excludedIdentity || diagnostics.excludedInvalid) warnings.push("Invalid, duplicate, unresolved, or ambiguous provider/canonical evidence was excluded before interpreting missing values as zero.");
  if (diagnostics.missingAsZero) warnings.push("Missing selected-format values are calculation-layer zero only; raw marketValue remains null.");
  return {
    status: isStale ? "STALE" as const : "READY" as const, ...input.query,
    baseline: { source: "statsguy" as const, format: "non_sf_redraft" as const, snapshotId: snapshot.id, sourceAsOf, retrievedAt: rankingTimestamp(snapshot.retrieved_at), lastObservedAt: rankingTimestamp(snapshot.last_observed_at), isStale },
    players, diagnostics, warnings,
  };
}