import { createHash, randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { pool } from "@workspace/db";
import { authorizeLeague } from "./leagueFoundation";
import { LeagueDomainError } from "./leagueErrors";
import { getLeagueOverview } from "./leagueOverview";
import {
  resolveMarketValueContext,
  STATS_GUY_FORMATS,
  type MarketValueContext,
} from "./marketValueContext";
import {
  type ExternalMarketValue,
  type MarketValueProvider,
  type MarketValueProviderResult,
} from "./marketValueProvider";
import { statsGuyMarketValueProvider } from "./statsGuyMarketValueProvider";
import { logger } from "./logger";
import { isMarketValueExcludedPosition } from "./marketValuePositions";

const PROVIDER = "statsguy" as const;
const BULK_REQUEST_KEY = "statsguy:players";
const FAILURE_RETRY_MS = 5 * 60 * 1000;
/** The daily boundary is 00:00 UTC; failures never advance the successful date. */
export function marketCooldownUntil(
  lastSuccessfulAt: string | null,
  previous: { status: string; startedAt: string; completedAt?: string | null; retryAfterSeconds: number | null } | null,
): number {
  const successUntil = lastSuccessfulAt ? Date.parse(`${lastSuccessfulAt.slice(0, 10)}T00:00:00.000Z`) + 86400000 : 0;
  const retryUntil = previous?.status === "FAILED"
    ? Date.parse(previous.completedAt ?? previous.startedAt) +
      (previous.retryAfterSeconds ? Math.max(FAILURE_RETRY_MS, previous.retryAfterSeconds * 1000) : FAILURE_RETRY_MS)
    : 0;
  return Math.max(successUntil, retryUntil);
}
const STALE_AFTER_MS = 48 * 60 * 60 * 1000;

type QueryClient = Pick<PoolClient, "query">;
const isSafeMarketValue = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= Number.MAX_SAFE_INTEGER;
/** Normalize one provider/persisted value without collapsing a valid zero. */
export const normalizeMarketValue = (value: unknown): number | null =>
  isSafeMarketValue(value) ? value : null;
/**
 * Re-export the provider contract from the core market-value entry point.
 */
export type { ExternalMarketValue, MarketValueProvider, MarketValueProviderResult };
export interface MarketValueCoverage {
  activeRosterPlayers: number; activeCanonicalPlayers: number;
  valuedActiveCanonicalPlayers: number; missingActiveCanonicalPlayers: number;
  unresolvedActivePlayers: number; ambiguousActivePlayers: number;
  excludedInactivePlayers: number; excludedPickRows: number;
  missingCanonicalPlayerIds: string[]; unresolvedActiveProviderPlayerIds: string[];
  ambiguousActiveProviderPlayerIds: string[];
}
export interface MarketValueAttempt {
  id: string; status: "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED";
  startedAt: string; completedAt: string | null; recordsFetched: number | null;
  recordsAccepted: number | null; counts: Record<string, number>; warnings: string[];
  error: string | null; retryAfterSeconds: number | null;
}
export interface MarketValueMetadata {
  provider: typeof PROVIDER; context: MarketValueContext | null;
  snapshotId: string | null; snapshotVersion: string | null;
  /** When the provider actually calculated the selected-format values. */
  providerValueAsOf: string | null;
  /** When DraftIQu first retrieved the selected snapshot. */
  retrievedAt: string | null;
  /** Last DraftIQu observation of this immutable provider value snapshot. */
  lastObservedAt: string | null;
  /** Last successful DraftIQu retrieval, distinct from providerValueAsOf. */
  lastSuccessfulRetrieval: string | null;
  latestAttempt: MarketValueAttempt | null; latestFailure: MarketValueAttempt | null;
  status: "AVAILABLE" | "STALE" | "UNAVAILABLE" | "UNSUPPORTED";
  isStale: boolean; staleReason: string | null; coverage: MarketValueCoverage; warnings: string[];
}
interface RunRow extends QueryResultRow {
  id: string; status: MarketValueAttempt["status"]; started_at: Date | string;
  completed_at: Date | string | null; records_fetched: number | null;
  records_accepted: number | null; counts: unknown; warnings: unknown; error: string | null;
  retry_after_seconds: number | null;
}
interface SnapshotRow extends QueryResultRow {
  id: string; provider_version: string; retrieved_at: Date | string;
  last_observed_at: Date | string; context: unknown;
}
const GLOBAL_VERSION = "statsguy-global-v1";
export const globalSnapshotQuery = `SELECT s.id, '${GLOBAL_VERSION}' AS provider_version,
 s.retrieved_at, s.retrieved_at AS last_observed_at,
 jsonb_build_object('providerValueAsOf', s.values_as_of->$1::text) AS context
 FROM global_market_state state JOIN global_market_snapshots s ON s.id = state.snapshot_id
 WHERE state.key = 'statsguy'`;
/** Global raw evidence is projected into the requested format at read time. */
export async function readMarketSnapshot(client: QueryClient, format: string, contextKey: string): Promise<SnapshotRow | null> {
  const current = await client.query<SnapshotRow>(globalSnapshotQuery, [format]);
  if (current.rows[0]) return current.rows[0];
  // Older deployments retain league-context snapshots until the first global acceptance.
  const legacy = await client.query<SnapshotRow>(
    `SELECT id, provider_version, retrieved_at, last_observed_at, context FROM market_value_snapshots
      WHERE provider = $1 AND context_key = $2 ORDER BY last_observed_at DESC, id DESC LIMIT 1`,
    [PROVIDER, contextKey],
  );
  return legacy.rows[0] ?? null;
}
export async function readMarketPlayers(client: QueryClient, snapshotId: string, format: string): Promise<PersistedMarketValueRow[]> {
  const global = await client.query<PersistedMarketValueRow>(
    `SELECT m.canonical_player_id, p.provider_player_id,
       CASE WHEN p.values ? $2::text THEN p.values->>$2::text ELSE NULL END AS market_value,
       CASE WHEN m.canonical_player_id IS NULL THEN 'UNRESOLVED' ELSE 'RESOLVED' END AS resolution_status,
       '{}'::jsonb AS resolution_metadata, p.raw_metadata
       FROM global_market_players p
       LEFT JOIN player_provider_ids m ON m.provider = 'sleeper' AND m.is_active = TRUE
         AND m.provider_player_id = p.provider_player_id
       WHERE p.snapshot_id = $1`, [snapshotId, format],
  );
  if (global.rows.length || (await client.query("SELECT 1 FROM global_market_snapshots WHERE id = $1", [snapshotId])).rows.length) return global.rows;
  return (await client.query<PersistedMarketValueRow>(
    `SELECT canonical_player_id, provider_player_id, market_value, resolution_status, resolution_metadata, raw_metadata
       FROM market_value_snapshot_players WHERE snapshot_id = $1`, [snapshotId],
  )).rows;
}
export interface PersistedMarketValueRow {
  canonical_player_id: string | null;
  provider_player_id?: string | null;
  market_value: string | number | null;
  resolution_status: string;
  resolution_metadata: unknown;
  raw_metadata?: unknown;
}
/**
 * Read-only projection of a historical UNRESOLVED provider row after its
 * Sleeper ID acquires a unique, active mapping. Never change historical raw
 * evidence, and never project AMBIGUOUS rows or multiply one canonical across
 * two active Sleeper IDs.
 */
export async function projectMarketSnapshotIdentities<T extends PersistedMarketValueRow>(
  client: QueryClient,
  rows: readonly T[],
): Promise<T[]> {
  const ids = [...new Set(rows.filter((row) =>
    row.resolution_status === "UNRESOLVED" && !row.canonical_player_id && row.provider_player_id,
  ).map((row) => row.provider_player_id!))];
  if (!ids.length) return [...rows];
  const mapping = await client.query<{
    provider_player_id: string;
    canonical_player_id: string;
    position: string | null;
    active_sleeper_ids: string;
  }>(
    `SELECT m.provider_player_id, m.canonical_player_id, p.position,
            (SELECT count(*) FROM player_provider_ids other
              WHERE other.provider = 'sleeper' AND other.is_active = TRUE
                AND other.canonical_player_id = m.canonical_player_id) AS active_sleeper_ids
       FROM player_provider_ids m
       JOIN canonical_players p ON p.id = m.canonical_player_id AND p.is_active = TRUE
      WHERE m.provider = 'sleeper' AND m.is_active = TRUE
        AND m.provider_player_id = ANY($1::text[])`,
    [ids],
  );
  const byId = new Map<string, { canonical: string; position: string | null }>();
  const rejected = new Set<string>();
  for (const row of mapping.rows) {
    if (Number(row.active_sleeper_ids) !== 1 || byId.has(row.provider_player_id)) {
      rejected.add(row.provider_player_id);
    } else byId.set(row.provider_player_id, { canonical: row.canonical_player_id, position: row.position });
  }
  return rows.map((row) => {
    const id = row.provider_player_id;
    const match = id && !rejected.has(id) ? byId.get(id) : null;
    return row.resolution_status === "UNRESOLVED" && !row.canonical_player_id && match
      ? { ...row, canonical_player_id: match.canonical, canonical_position: match.position, resolution_status: "RESOLVED" }
      : row;
  });
}
export interface PersistedMarketValueAdaptation {
  values: ReadonlyMap<string, number>;
  providerValues: ReadonlyMap<string, number>;
  ambiguousCanonicalIds: ReadonlySet<string>;
  duplicateCanonicalIds: ReadonlySet<string>;
  invalidCanonicalIds: ReadonlySet<string>;
}
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const runId = () => `mvr_${randomUUID().replace(/-/g, "")}`;
export const marketValueSnapshotIdentity = (key: string, asOf: string) =>
  `mvs_${hash(`${key}\0${asOf}`).slice(0, 32)}`;
const iso = (value: Date | string | null | undefined) => value == null ? null : new Date(value).toISOString();
const finite = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const numRecord = (value: unknown): Record<string, number> => {
  const source = record(value) ?? {};
  return Object.fromEntries(Object.entries(source).filter(([, item]) => typeof item === "number" && Number.isFinite(item))) as Record<string, number>;
};
const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
/** Present legacy run diagnostics under current calculation semantics without rewriting the run. */
export function marketValueCalculationWarning(warning: string): string {
  return /^\d+ Stats Guy player record\(s\) have no value for the selected format and were excluded from rankings values\.$/.test(warning)
    ? warning.replace(
        "and were excluded from rankings values.",
        "in the raw provider data. DraftIQu treats selected-format absence as $0/non-factor for players with valid identities.",
      )
    : warning;
}
/**
 * Convert persisted provider rows into the calculation-layer map shared by
 * metadata coverage and the Power Rankings optimizer.
 *
 * The raw snapshot remains untouched: NULL means the provider omitted the
 * selected format and is therefore left out of the map (zero once a snapshot
 * exists). Invalid values and identity conflicts use a NaN sentinel so an
 * absent key can never accidentally mask corruption or ambiguity.
 */
export function adaptPersistedMarketValueRows(
  rows: readonly PersistedMarketValueRow[],
  context?: Pick<MarketValueContext, "tep"> | null,
): PersistedMarketValueAdaptation {
  const values = new Map<string, number>();
  const providerValues = new Map<string, number>();
  const seenCanonical = new Set<string>();
  const ambiguousCanonicalIds = new Set<string>();
  const duplicateCanonicalIds = new Set<string>();
  const invalidCanonicalIds = new Set<string>();

  for (const row of rows) {
    const ambiguousCanonicalId = record(row.resolution_metadata)?.ambiguousCanonicalPlayerId;
    const canonicalId =
      row.resolution_status === "AMBIGUOUS" &&
      typeof ambiguousCanonicalId === "string" &&
      ambiguousCanonicalId.trim().length > 0
        ? ambiguousCanonicalId.trim()
        : row.canonical_player_id;
    if (typeof canonicalId !== "string" || canonicalId.trim().length === 0) continue;
    const id = canonicalId.trim();
    if (seenCanonical.has(id)) duplicateCanonicalIds.add(id);
    else seenCanonical.add(id);

    if (row.resolution_status !== "RESOLVED") {
      if (row.resolution_status === "AMBIGUOUS") ambiguousCanonicalIds.add(id);
      invalidCanonicalIds.add(id);
      continue;
    }
    // Persisted NULL is the provider's absent selected-format value.
    if (row.market_value === null) continue;
    const value = finite(row.market_value);
    if (!isSafeMarketValue(value)) {
      invalidCanonicalIds.add(id);
      continue;
    }
    const position = record(record(row.raw_metadata)?.player)?.position;
    // Always derive league values from immutable provider rows, never from an
    // already-adjusted map. All league read projections share this boundary.
    const adjusted = context && context.tep > 0 &&
      typeof position === "string" && position.trim().toUpperCase() === "TE"
      ? value * 1.149
      : value;
    if (!duplicateCanonicalIds.has(id)) {
      values.set(id, adjusted);
      providerValues.set(id, value);
    }
  }

  for (const id of duplicateCanonicalIds) {
    values.delete(id);
    invalidCanonicalIds.add(id);
  }
  for (const id of invalidCanonicalIds) {
    values.set(id, Number.NaN);
    providerValues.delete(id);
  }

  return {
    values,
    providerValues,
    ambiguousCanonicalIds,
    duplicateCanonicalIds,
    invalidCanonicalIds,
  };
}
function responseRun(row: RunRow): MarketValueAttempt {
  return { id: row.id, status: row.status, startedAt: new Date(row.started_at).toISOString(), completedAt: iso(row.completed_at), recordsFetched: row.records_fetched === null ? null : Number(row.records_fetched), recordsAccepted: row.records_accepted === null ? null : Number(row.records_accepted), counts: numRecord(row.counts), warnings: list(row.warnings), error: row.error, retryAfterSeconds: row.retry_after_seconds === null ? null : Number(row.retry_after_seconds) };
}
function emptyCoverage(): MarketValueCoverage {
  return { activeRosterPlayers: 0, activeCanonicalPlayers: 0, valuedActiveCanonicalPlayers: 0, missingActiveCanonicalPlayers: 0, unresolvedActivePlayers: 0, ambiguousActivePlayers: 0, excludedInactivePlayers: 0, excludedPickRows: 0, missingCanonicalPlayerIds: [], unresolvedActiveProviderPlayerIds: [], ambiguousActiveProviderPlayerIds: [] };
}
async function acquireBulkLock(client: QueryClient): Promise<boolean> {
  const result = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS locked", [BULK_REQUEST_KEY]);
  return result.rows[0]?.locked === true;
}
async function releaseBulkLock(client: QueryClient): Promise<void> {
  await client.query("SELECT pg_advisory_unlock(hashtext($1))", [BULK_REQUEST_KEY]).catch(() => undefined);
}
async function recoverRuns(client: QueryClient): Promise<void> {
  await client.query(
    `UPDATE global_market_runs SET status = 'FAILED', completed_at = NOW(),
      error = COALESCE(error, 'Market-value synchronization lease expired')
     WHERE status = 'RUNNING'`,
  );
  // Old deployments used the identical session lock; only after acquiring it
  // can an abandoned legacy RUNNING row be called orphaned.
  await client.query(`UPDATE market_value_sync_runs SET status='FAILED',completed_at=NOW(),
    error=COALESCE(error,'Market-value synchronization lease expired'),updated_at=NOW()
    WHERE provider=$1 AND request_key=$2 AND status='RUNNING'`, [PROVIDER, BULK_REQUEST_KEY]);
}

/** Cheap provider-global admission view, independent of league format and snapshot age. */
export interface GlobalMarketEligibility {
  snapshotId: string | null; valuesAsOf: Record<string, string> | null; syncDate: string | null;
  startedAt: string | null; completedAt: string | null; lastError: string | null;
  lastSuccessfulAt: string | null; retryAt: string | null; running: boolean;
  lastAttempt: { id: string; status: string; startedAt: string; completedAt: string | null; error: string | null; counts: Record<string, number> } | null;
}
export async function marketBulkEligibility(client?: QueryClient): Promise<GlobalMarketEligibility> {
  if (client) return readGlobalEligibility(client);
  const owned = await pool.connect();
  let available = false;
  try {
    available = await acquireBulkLock(owned);
    if (available) await recoverRuns(owned);
    return await readGlobalEligibility(owned);
  } finally {
    if (available) await releaseBulkLock(owned);
    owned.release();
  }
}
async function readGlobalEligibility(client: QueryClient): Promise<GlobalMarketEligibility> {
  const result = await client.query<{ id: string | null; started_at: Date | string | null; completed_at: Date | string | null; retry_after_seconds: number | null; status: string | null; error: string | null; counts: unknown; last_success: Date | string | null; snapshot_id: string | null; sync_date: string | null; values_as_of: unknown }>(
    `SELECT attempt.id, attempt.started_at, attempt.completed_at, attempt.retry_after_seconds,
            attempt.status, attempt.error, attempt.counts, state.last_successful_at AS last_success,
            state.snapshot_id, state.sync_date, snapshot.values_as_of
       FROM (SELECT 1) anchor
       LEFT JOIN LATERAL (
         SELECT id, started_at, completed_at, retry_after_seconds, status, error, counts
           FROM global_market_runs
          ORDER BY started_at DESC, id DESC LIMIT 1
       ) attempt ON TRUE
       LEFT JOIN global_market_state state ON state.key = 'statsguy'
       LEFT JOIN global_market_snapshots snapshot ON snapshot.id = state.snapshot_id`,
  );
  const previous = result.rows[0]!;
  // An accepted legacy bulk is still a provider request. Never spend another
  // request merely because this deployment has not accepted a global snapshot.
  const legacy = previous.snapshot_id ? null : (await client.query<{ completed_at: Date | string; status: string; started_at: Date | string; retry_after_seconds: number | null }>(
    `SELECT completed_at, status, started_at, retry_after_seconds FROM market_value_sync_runs
       WHERE provider = $1 AND request_key = $2 AND status IN ('SUCCESS', 'PARTIAL')
       ORDER BY completed_at DESC LIMIT 1`,
    [PROVIDER, BULK_REQUEST_KEY],
  )).rows[0];
  const legacyAttempt = previous.snapshot_id ? null : (await client.query<{ completed_at: Date | string | null; status: string; started_at: Date | string; retry_after_seconds: number | null }>(
    `SELECT completed_at, status, started_at, retry_after_seconds FROM market_value_sync_runs
       WHERE provider = $1 AND request_key = $2 ORDER BY started_at DESC, id DESC LIMIT 1`,
    [PROVIDER, BULK_REQUEST_KEY],
  )).rows[0];
  const lastSuccessfulAt = iso(previous.last_success ?? legacy?.completed_at);
  const until = marketCooldownUntil(lastSuccessfulAt, previous.id
    ? { status: previous.status!, startedAt: iso(previous.started_at)!, completedAt: iso(previous.completed_at), retryAfterSeconds: previous.retry_after_seconds }
    : legacyAttempt ? { status: legacyAttempt.status, startedAt: iso(legacyAttempt.started_at)!, completedAt: iso(legacyAttempt.completed_at), retryAfterSeconds: legacyAttempt.retry_after_seconds } : null);
  return { snapshotId: previous.snapshot_id, valuesAsOf: record(previous.values_as_of) as Record<string, string> | null,
    syncDate: previous.sync_date, startedAt: iso(previous.started_at), completedAt: iso(previous.completed_at), lastError: previous.error,
    lastSuccessfulAt, retryAt: until > Date.now() ? new Date(until).toISOString() : null,
    running: previous?.status === "RUNNING",
    lastAttempt: previous.id ? { id: previous.id, status: previous.status!, startedAt: iso(previous.started_at)!,
      completedAt: iso(previous.completed_at), error: previous.error, counts: numRecord(previous.counts) } : null };
}
async function currentContext(client: QueryClient, userId: string, leagueId: string) {
  await authorizeLeague(client as PoolClient, userId, leagueId);
  const result = await client.query(
    `SELECT l.season, s.ppr_value, s.team_count, s.qb_slots, s.superflex, s.values
       FROM leagues l JOIN LATERAL (
         SELECT * FROM league_settings_versions WHERE league_id = l.id ORDER BY revision DESC LIMIT 1
       ) s ON TRUE WHERE l.id = $1`, [leagueId],
  );
  const row = result.rows[0];
  return resolveMarketValueContext({ league: { season: row?.season, settings: { pprValue: finite(row?.ppr_value), teamCount: finite(row?.team_count), qbSlots: finite(row?.qb_slots), superflex: row?.superflex, values: row?.values } } });
}
export function calculateMarketValueCoverage(
  players: readonly {
    canonicalPlayerId?: string | null;
    providerPlayerId?: string | null;
    rosterStatus?: string | null;
    position?: string | null;
    eligiblePositions?: readonly string[] | null;
  }[],
  values: ReadonlyMap<string, number> | undefined,
  ambiguousCanonicalIds: ReadonlySet<string> = new Set(),
): MarketValueCoverage {
  const result = emptyCoverage(); const canonical = new Set<string>();
  for (const player of players) {
    if (player.rosterStatus === "IR" || player.rosterStatus === "TAXI") { result.excludedInactivePlayers++; continue; }
    // K/DST slots remain legal lineup positions, but Stats Guy does not
    // provide market values for them. Exclude them before identity resolution
    // so they cannot become unresolved or missing market-value players.
    if (isMarketValueExcludedPosition(player)) continue;
    result.activeRosterPlayers++;
    if (typeof player.canonicalPlayerId !== "string" || !player.canonicalPlayerId.trim()) {
      result.unresolvedActivePlayers++;
      if (typeof player.providerPlayerId === "string" && player.providerPlayerId.trim()) {
        result.unresolvedActiveProviderPlayerIds.push(player.providerPlayerId);
      }
      continue;
    }
    canonical.add(player.canonicalPlayerId);
    if (ambiguousCanonicalIds.has(player.canonicalPlayerId)) {
      result.ambiguousActivePlayers++;
      if (typeof player.providerPlayerId === "string" && player.providerPlayerId.trim()) {
        result.ambiguousActiveProviderPlayerIds.push(player.providerPlayerId);
      }
    }
  }
  result.activeCanonicalPlayers = canonical.size;
  for (const id of canonical) {
    if (ambiguousCanonicalIds.has(id)) continue;
    /*
     * No map means that there is no compatible provider snapshot.  Absence is
     * only a calculation-layer zero after a compatible snapshot exists.
     * Within a snapshot, an omitted/null row is zero, while a non-finite or
     * otherwise invalid sentinel remains unavailable.
     */
    if (values === undefined) {
      result.missingActiveCanonicalPlayers++;
      result.missingCanonicalPlayerIds.push(id);
    } else if (!values.has(id)) {
      result.valuedActiveCanonicalPlayers++;
    } else {
      const value = values.get(id);
      if (isSafeMarketValue(value)) result.valuedActiveCanonicalPlayers++;
      else {
        result.missingActiveCanonicalPlayers++;
        result.missingCanonicalPlayerIds.push(id);
      }
    }
  }
  result.missingCanonicalPlayerIds.sort(); result.unresolvedActiveProviderPlayerIds.sort();
  result.ambiguousActiveProviderPlayerIds.sort();
  return result;
}
function coverage(overview: Awaited<ReturnType<typeof getLeagueOverview>>, values: ReadonlyMap<string, number> | undefined, ambiguousCanonicalIds: ReadonlySet<string> = new Set()): MarketValueCoverage {
  return calculateMarketValueCoverage(
    overview.rosters.flatMap((roster) => roster.players),
    values,
    ambiguousCanonicalIds,
  );
}
function snapshotAsOf(snapshot: SnapshotRow | null): string | null {
  const value = record(snapshot?.context)?.providerValueAsOf;
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}
export async function getMarketValueMetadata(userId: string, leagueId: string, options: { client?: PoolClient; overview?: Awaited<ReturnType<typeof getLeagueOverview>> } = {}): Promise<MarketValueMetadata> {
  const overview = options.overview ?? await getLeagueOverview(userId, leagueId);
  const owned = options.client ? null : await pool.connect(); const client = options.client ?? owned!;
  try {
    const resolved = resolveMarketValueContext(overview);
    if (!resolved.context) {
      const failed = await client.query<RunRow>(`SELECT id, status, started_at, completed_at, records_fetched, records_accepted, counts, warnings, error, retry_after_seconds FROM global_market_runs ORDER BY started_at DESC, id DESC LIMIT 1`);
      const latestAttempt = failed.rows[0] ? responseRun(failed.rows[0]) : null;
      return { provider: PROVIDER, context: null, snapshotId: null, snapshotVersion: null, providerValueAsOf: null, retrievedAt: null, lastObservedAt: null, lastSuccessfulRetrieval: null, latestAttempt, latestFailure: latestAttempt?.status === "FAILED" ? latestAttempt : null, status: "UNSUPPORTED", isStale: true, staleReason: latestAttempt?.error ?? "Persisted league settings are not supported by Stats Guy.", coverage: await coverage(overview, undefined), warnings: resolved.reasons };
    }
    const context = resolved.context;
    const snapshot = await readMarketSnapshot(client, context.format, context.contextKey);
    let adapted: PersistedMarketValueAdaptation = {
      values: new Map(),
      providerValues: new Map(),
      ambiguousCanonicalIds: new Set(),
      duplicateCanonicalIds: new Set(),
      invalidCanonicalIds: new Set(),
    };
    if (snapshot) {
      adapted = adaptPersistedMarketValueRows(await projectMarketSnapshotIdentities(client, await readMarketPlayers(client, snapshot.id, context.format)), context);
    }
    const attempts = await client.query<RunRow>(`SELECT id, status, started_at, completed_at, records_fetched, records_accepted, counts, warnings, error, retry_after_seconds FROM global_market_runs ORDER BY started_at DESC, id DESC`);
    const latestAttempt = attempts.rows[0] ? responseRun(attempts.rows[0]) : null;
    const latestFailureRow = attempts.rows.find((row) => row.status === "FAILED");
    const asOf = snapshotAsOf(snapshot);
    const staleByAge = !asOf || Date.now() - new Date(asOf).getTime() > STALE_AFTER_MS;
    const staleReason = !snapshot ? "No compatible Stats Guy market-value snapshot is available." : latestAttempt?.status === "FAILED" ? "The latest market-value synchronization failed; showing the last successful snapshot." : staleByAge && !context.isDynasty ? "The Stats Guy redraft value timestamp is older than 48 hours. Redraft values can legitimately freeze during the offseason; this is not a provider failure." : staleByAge ? "The provider value timestamp is older than 48 hours." : null;
    const valueCoverage = await coverage(overview, snapshot ? adapted.values : undefined, adapted.ambiguousCanonicalIds);
    const warnings = [...(latestAttempt?.warnings ?? []).map(marketValueCalculationWarning), ...(staleByAge && !context.isDynasty ? ["Stats Guy redraft values may remain frozen outside the fantasy season; the older provider value timestamp is shown without treating the provider as failed."] : []), ...(valueCoverage.unresolvedActivePlayers ? [`${valueCoverage.unresolvedActivePlayers} active roster player(s) have no canonical player ID.`] : []), ...(valueCoverage.ambiguousActivePlayers ? [`${valueCoverage.ambiguousActivePlayers} active roster player(s) have ambiguous Stats Guy-to-canonical mappings; those values were excluded.`] : []), ...(valueCoverage.missingActiveCanonicalPlayers ? [`${valueCoverage.missingActiveCanonicalPlayers} active canonical roster player(s) lack a compatible market value.`] : []), ...(adapted.duplicateCanonicalIds.size ? ["A persisted snapshot has duplicate canonical identities; those values were excluded."] : [])];
    return { provider: PROVIDER, context, snapshotId: snapshot?.id ?? null, snapshotVersion: snapshot?.provider_version ?? null, providerValueAsOf: asOf, retrievedAt: iso(snapshot?.retrieved_at), lastObservedAt: iso(snapshot?.last_observed_at), lastSuccessfulRetrieval: iso(snapshot?.last_observed_at), latestAttempt, latestFailure: latestFailureRow ? responseRun(latestFailureRow) : null, status: !snapshot ? "UNAVAILABLE" : staleReason ? "STALE" : "AVAILABLE", isStale: staleReason !== null, staleReason, coverage: valueCoverage, warnings };
  } finally { owned?.release(); }
}
export async function syncMarketValues(userId: string, leagueId: string, options: { fetchPlayers?: (context: MarketValueContext) => Promise<MarketValueProviderResult> } = {}): Promise<MarketValueMetadata> {
  await syncGlobalMarketValues(options, { userId, leagueId });
  return getMarketValueMetadata(userId, leagueId);
}
export async function syncGlobalMarketValues(
  options: { fetchPlayers?: (context: MarketValueContext) => Promise<MarketValueProviderResult> } = {},
  authorizedLeague?: { userId: string; leagueId: string },
): Promise<void> {
  // Authorization precedes the global lock; the provider call cannot grant league access.
  const client = await pool.connect();
  let locked = false;
  let run: string | null = null;
  let accepted = false;
  try {
    const resolved = authorizedLeague
      ? await currentContext(client, authorizedLeague.userId, authorizedLeague.leagueId)
      : { context: { season: new Date().getUTCFullYear(), format: "non_sf_redraft", isDynasty: false,
          numQbs: 1, numTeams: 0, ppr: 0, tep: 0, version: "market-value-context-v2", contextKey: "statsguy:global" } as MarketValueContext };
    const providerContext = resolved.context ?? { season: new Date().getUTCFullYear(), format: "non_sf_redraft",
      isDynasty: false, numQbs: 1, numTeams: 0, ppr: 0, tep: 0,
      version: "market-value-context-v2", contextKey: "statsguy:global" } as MarketValueContext;
    locked = await acquireBulkLock(client);
    if (!locked) throw new LeagueDomainError("A Stats Guy bulk market-value synchronization is already running.", 409, "MARKET_VALUE_SYNC_IN_PROGRESS");
    await recoverRuns(client);
    const eligibility = await readGlobalEligibility(client);
    if (eligibility.retryAt) return;
    run = runId();
    await client.query("INSERT INTO global_market_runs(id,status) VALUES ($1,'RUNNING')", [run]);
    await client.query(`INSERT INTO global_market_state(key, latest_run_id) VALUES ('statsguy',$1)
      ON CONFLICT(key) DO UPDATE SET latest_run_id=EXCLUDED.latest_run_id`, [run]);
    const fetched = await (options.fetchPlayers ?? statsGuyMarketValueProvider.fetchPlayers)(providerContext);
    if (!fetched.ok) {
      await client.query(`UPDATE global_market_runs SET status='FAILED',completed_at=clock_timestamp(),error=$2,
        retry_after_seconds=$3 WHERE id=$1 AND status='RUNNING'`, [run, fetched.error.message, fetched.error.retryAfterSeconds ?? null]);
      return;
    }
    validateGlobalDataset(fetched.dataset);
    await client.query("BEGIN");
    const snapshotId = `gm_${randomUUID().replace(/-/g, "")}`;
    await client.query("INSERT INTO global_market_snapshots(id,values_as_of) VALUES ($1,$2::jsonb)",
      [snapshotId, JSON.stringify(fetched.dataset.valuesAsOf)]);
    // A single shared metadata-only compatibility row preserves the existing
    // ranking_sets FK. Provider values live exclusively in global_market_players.
    await client.query(`INSERT INTO market_value_snapshots
      (id,provider,context_key,season,provider_version,context,content_hash)
      VALUES ($1,'statsguy','statsguy:global',$2,'statsguy-global-v1',$3::jsonb,$1)`,
      [snapshotId, new Date().getUTCFullYear(), JSON.stringify({
        version: GLOBAL_VERSION, season: new Date().getUTCFullYear(), format: "non_sf_redraft",
        isDynasty: false, providerValueAsOf: fetched.dataset.valuesAsOf.non_sf_redraft,
      })]);
    for (const player of fetched.dataset.values) {
      await client.query(`INSERT INTO global_market_players(snapshot_id,provider_player_id,values,raw_metadata)
        VALUES ($1,$2,$3::jsonb,$4::jsonb)`, [snapshotId, player.providerPlayerId,
        JSON.stringify(player.values), JSON.stringify({ player: { id: player.providerPlayerId, name: player.displayName, team: player.team, position: player.position } })]);
    }
    await client.query(`UPDATE global_market_runs SET status='SUCCESS',completed_at=clock_timestamp(),
      snapshot_id=$2,records_fetched=$3,records_accepted=$3,counts=$4::jsonb
      WHERE id=$1 AND status='RUNNING'`, [run, snapshotId, fetched.dataset.values.length, JSON.stringify({ returned: fetched.dataset.values.length })]);
    await client.query(`UPDATE global_market_state SET snapshot_id=$1,last_successful_at=clock_timestamp(),
      sync_date=(clock_timestamp() AT TIME ZONE 'UTC')::date::text WHERE key='statsguy'`, [snapshotId]);
    await client.query("COMMIT");
    accepted = true;
    return;
  } catch (error) {
    if (!accepted) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (run) await client.query(`UPDATE global_market_runs SET status='FAILED',completed_at=clock_timestamp(),
        error=COALESCE(error,$2) WHERE id=$1 AND status='RUNNING'`,
      [run, error instanceof Error ? error.message : "Market synchronization failed"]).catch(() => undefined);
    }
    throw error;
  } finally {
    if (locked) await releaseBulkLock(client);
    client.release();
  }
}
export function validateGlobalDataset(dataset: { values: ExternalMarketValue[]; valuesAsOf: Readonly<Record<string, string>> }): void {
  if (!dataset.values.length || new Set(dataset.values.map(p => p.providerPlayerId)).size !== dataset.values.length)
    throw new Error("Stats Guy bulk response has no unique player identities.");
  if (!dataset.values.some(p => Object.values(p.values).some(isSafeMarketValue)))
    throw new Error("Stats Guy bulk response contains no numeric values in any format.");
  for (const format of STATS_GUY_FORMATS) {
    if (!dataset.valuesAsOf[format] || !Number.isFinite(Date.parse(dataset.valuesAsOf[format])))
      throw new Error(`Stats Guy bulk response has invalid ${format} valuesAsOf.`);
  }
  for (const player of dataset.values) {
    if (!player.providerPlayerId.trim()) throw new Error("Stats Guy bulk response has an empty player ID.");
    for (const value of Object.values(player.values)) if (value !== undefined && value !== null && !isSafeMarketValue(value))
      throw new Error("Stats Guy bulk response contains an invalid market value.");
  }
}
/** Read-only provider-neutral adapter used by the locked Power Rankings engine. */
export async function getPersistedMarketValuesForPowerRankings(userId: string, leagueId: string, overview: Awaited<ReturnType<typeof getLeagueOverview>>): Promise<{ values: ReadonlyMap<string, number> | undefined; providerValues?: ReadonlyMap<string, number>; positions: ReadonlyMap<string, string>; metadata: MarketValueMetadata }> {
  const metadata = await getMarketValueMetadata(userId, leagueId, { overview });
  if (!metadata.context || !metadata.snapshotId) return { values: undefined, positions: new Map(), metadata };
  const rows = await readMarketPlayers(pool, metadata.snapshotId, metadata.context.format);
  // Only identities accepted by the same calculation adapter may enter the
  // replacement pool. Canonical metadata supplies positions beyond the league rosters.
  const projected = await projectMarketSnapshotIdentities(pool, rows);
  const adapted = adaptPersistedMarketValueRows(projected, metadata.context);
  const values = adapted.values;
  const positions = new Map<string, string>();
  for (const row of projected) {
    const id = row.canonical_player_id;
    if (id && values.has(id)) {
      // A newly projected row did not have a canonical at snapshot capture.
      const position = record(record(row.raw_metadata)?.player)?.position;
      if (typeof position === "string" && position.trim()) positions.set(id, position.trim().toUpperCase());
    }
  }
  // providerValues are the same quotes before the flat tight-end premium multiplier.
  return { values, providerValues: adapted.providerValues, positions, metadata };
}