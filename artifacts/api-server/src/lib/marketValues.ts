import { createHash, randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { pool } from "@workspace/db";
import { authorizeLeague } from "./leagueFoundation";
import { LeagueDomainError } from "./leagueErrors";
import { getLeagueOverview } from "./leagueOverview";
import {
  resolveMarketValueContext,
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
import {
  fetchSleeperPlayerCatalog, getLeagueSleeperIdentityIds,
  populateSleeperPlayerIdentities, type SleeperPlayerCatalog,
} from "./sleeperIdentity";

const PROVIDER = "statsguy" as const;
const BULK_REQUEST_KEY = "statsguy:players";
const RATE_LIMIT_MS = 24 * 60 * 60 * 1000;
const BULK_RETRY_AFTER_SECONDS = RATE_LIMIT_MS / 1000;
const FAILURE_RETRY_MS = 5 * 60 * 1000;
/** Successful retrievals gate the whole provider; failures only impose retry backoff. */
export function marketCooldownUntil(
  lastSuccessfulAt: string | null,
  previous: { status: string; startedAt: string; completedAt?: string | null; retryAfterSeconds: number | null } | null,
): number {
  const successUntil = lastSuccessfulAt ? Date.parse(lastSuccessfulAt) + RATE_LIMIT_MS : 0;
  const retryUntil = previous?.status === "FAILED"
    ? Date.parse(previous.completedAt ?? previous.startedAt) +
      (previous.retryAfterSeconds ? Math.max(FAILURE_RETRY_MS, previous.retryAfterSeconds * 1000) : FAILURE_RETRY_MS)
    : 0;
  return Math.max(successUntil, retryUntil);
}
const STALE_AFTER_MS = 48 * 60 * 60 * 1000;

type QueryClient = Pick<PoolClient, "query">;
type ResolutionStatus = "RESOLVED" | "UNRESOLVED" | "AMBIGUOUS";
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
interface ResolvedPlayer {
  player: ExternalMarketValue;
  canonicalPlayerId: string | null;
  ambiguousCanonicalPlayerId: string | null;
  status: ResolutionStatus;
}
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
const playerRowId = (snapshot: string, player: string) => `mvsp_${hash(`${snapshot}\0${player}`).slice(0, 32)}`;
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
    `UPDATE market_value_sync_runs SET status = 'FAILED', completed_at = NOW(),
      error = COALESCE(error, 'Market-value synchronization lease expired'),
      warnings = CASE WHEN jsonb_typeof(warnings) = 'array' THEN warnings || '["Recovered stale RUNNING market-value synchronization"]'::jsonb ELSE '["Recovered stale RUNNING market-value synchronization"]'::jsonb END,
      updated_at = NOW()
     WHERE provider = $1 AND request_key = $2 AND status = 'RUNNING'`,
    [PROVIDER, BULK_REQUEST_KEY],
  );
}
async function assertBulkCooldown(client: QueryClient): Promise<void> {
  const result = await client.query<{ started_at: Date | string; completed_at: Date | string | null; retry_after_seconds: number | null; status: string }>(
    `SELECT started_at, completed_at, retry_after_seconds, status FROM market_value_sync_runs
     WHERE provider = $1 AND request_key = $2 ORDER BY started_at DESC, id DESC LIMIT 1`,
    [PROVIDER, BULK_REQUEST_KEY],
  );
  const previous = result.rows[0];
  // Accepted PARTIAL runs have a usable snapshot and count as successful pulls.
  // Failed attempts never reset the successful 24-hour clock. They have a short
  // retry backoff (or the provider's longer explicit Retry-After) instead.
  const successful = await client.query<{ completed_at: Date | string }>(
    `SELECT completed_at FROM market_value_sync_runs
       WHERE provider = $1 AND request_key = $2 AND status IN ('SUCCESS', 'PARTIAL')
       ORDER BY completed_at DESC LIMIT 1`,
    [PROVIDER, BULK_REQUEST_KEY],
  );
  const remaining = marketCooldownUntil(iso(successful.rows[0]?.completed_at),
    previous ? { status: previous.status, startedAt: iso(previous.started_at)!, completedAt: iso(previous.completed_at), retryAfterSeconds: previous.retry_after_seconds } : null) - Date.now();
  if (remaining > 0) throw new LeagueDomainError(
    "Stats Guy bulk values were requested recently. One bulk refresh per day is sufficient; try again after the cooldown.",
    429, "MARKET_VALUE_RATE_LIMITED", { retryAfterSeconds: Math.ceil(remaining / 1000) },
  );
}

/** Cheap provider-global admission view, independent of league format and snapshot age. */
export async function marketBulkEligibility(): Promise<{ lastSuccessfulAt: string | null; retryAt: string | null; running: boolean;
  lastAttempt: { id: string; status: string; startedAt: string; completedAt: string | null; error: string | null; counts: Record<string, number> } | null }> {
  const client = await pool.connect();
  let available = false;
  try {
    available = await acquireBulkLock(client);
    if (available) await recoverRuns(client);
  } finally {
    if (available) await releaseBulkLock(client);
    client.release();
  }
  const result = await pool.query<{ id: string | null; started_at: Date | string | null; completed_at: Date | string | null; retry_after_seconds: number | null; status: string | null; error: string | null; counts: unknown; last_success: Date | string | null }>(
    `SELECT attempt.id, attempt.started_at, attempt.completed_at, attempt.retry_after_seconds,
            attempt.status, attempt.error, attempt.counts, success.completed_at AS last_success
       FROM (SELECT 1) anchor
       LEFT JOIN LATERAL (
         SELECT id, started_at, completed_at, retry_after_seconds, status, error, counts
           FROM market_value_sync_runs WHERE provider = $1 AND request_key = $2
          ORDER BY started_at DESC, id DESC LIMIT 1
       ) attempt ON TRUE
       LEFT JOIN LATERAL (
         SELECT completed_at FROM market_value_sync_runs
          WHERE provider = $1 AND request_key = $2 AND status IN ('SUCCESS', 'PARTIAL')
          ORDER BY completed_at DESC LIMIT 1
       ) success ON TRUE`, [PROVIDER, BULK_REQUEST_KEY],
  );
  const previous = result.rows[0];
  const lastSuccessfulAt = iso(previous.last_success);
  const until = marketCooldownUntil(lastSuccessfulAt, previous.id
    ? { status: previous.status!, startedAt: iso(previous.started_at)!, completedAt: iso(previous.completed_at), retryAfterSeconds: previous.retry_after_seconds }
    : null);
  return { lastSuccessfulAt, retryAt: until > Date.now() ? new Date(until).toISOString() : null,
    running: previous?.status === "RUNNING",
    lastAttempt: previous.id ? { id: previous.id, status: previous.status!, startedAt: iso(previous.started_at)!,
      completedAt: iso(previous.completed_at), error: previous.error, counts: numRecord(previous.counts) } : null };
}
async function insertRun(client: QueryClient, id: string, leagueId: string, context: MarketValueContext | null, error?: string): Promise<void> {
  await client.query(
    `INSERT INTO market_value_sync_runs
      (id, league_id, provider, context_key, request_key, season, context, status, completed_at, error, retry_after_seconds)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, CASE WHEN $8 = 'FAILED' THEN NOW() ELSE NULL END, $9, $10)`,
    [
      id, leagueId, PROVIDER, context?.contextKey ?? `unsupported:${leagueId}`,
      context ? BULK_REQUEST_KEY : `unsupported:${leagueId}`,
      context?.season ?? null, context ? JSON.stringify(context) : null,
      error ? "FAILED" : "RUNNING", error ?? null,
      // A supported sync has passed the global guard and is now an actual
      // provider attempt. Retain its server-enforced cooldown from RUNNING
      // through every terminal outcome. Unsupported diagnostic rows never
      // called the provider and intentionally expose no retry interval.
      context ? BULK_RETRY_AFTER_SECONDS : null,
    ],
  );
}
async function finishRun(client: QueryClient, id: string, status: MarketValueAttempt["status"], input: { snapshotId?: string | null; recordsFetched?: number; recordsAccepted?: number; counts?: Record<string, number>; warnings?: string[]; error?: string | null; retryAfterSeconds?: number | null }): Promise<void> {
  await client.query(
    `UPDATE market_value_sync_runs SET status = $1, completed_at = NOW(), snapshot_id = $2,
      records_fetched = $3, records_accepted = $4, counts = $5::jsonb, warnings = $6::jsonb,
      error = $7, retry_after_seconds = COALESCE($8, retry_after_seconds), updated_at = NOW()
     WHERE id = $9 AND status = 'RUNNING'`,
    [status, input.snapshotId ?? null, input.recordsFetched ?? null, input.recordsAccepted ?? null, JSON.stringify(input.counts ?? {}), JSON.stringify(input.warnings ?? []), input.error ?? null, input.retryAfterSeconds ?? null, id],
  );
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
async function resolvePlayers(client: QueryClient, players: ExternalMarketValue[]): Promise<ResolvedPlayer[]> {
  const ids = players.map((player) => player.providerPlayerId);
  const mappings = ids.length === 0 ? [] : (await client.query<{ provider_player_id: string; canonical_player_id: string }>(
    `SELECT provider_player_id, canonical_player_id FROM player_provider_ids
      WHERE provider = 'sleeper' AND is_active = TRUE AND provider_player_id = ANY($1::text[])`, [ids],
  )).rows;
  const bySleeperId = new Map(mappings.map((item) => [item.provider_player_id, item.canonical_player_id]));
  const resolved: ResolvedPlayer[] = players.map((player) => {
    const canonicalPlayerId = bySleeperId.get(player.providerPlayerId) ?? null;
    return {
      player,
      canonicalPlayerId,
      ambiguousCanonicalPlayerId: null,
      status: canonicalPlayerId ? "RESOLVED" : "UNRESOLVED",
    };
  });
  // Sleeper identities are authoritative, but a malformed local mapping can
  // still point two distinct Sleeper IDs at one canonical person. Do not
  // choose first/last provider value: both become explicitly ambiguous.
  const byCanonical = new Map<string, ResolvedPlayer[]>();
  for (const row of resolved) {
    if (!row.canonicalPlayerId) continue;
    const group = byCanonical.get(row.canonicalPlayerId) ?? [];
    group.push(row);
    byCanonical.set(row.canonicalPlayerId, group);
  }
  for (const [canonicalPlayerId, group] of byCanonical) {
    if (group.length < 2) continue;
    for (const row of group) {
      row.canonicalPlayerId = null;
      row.ambiguousCanonicalPlayerId = canonicalPlayerId;
      row.status = "AMBIGUOUS";
    }
  }
  return resolved;
}
function selectedValueRows(rows: ResolvedPlayer[], context: MarketValueContext) {
  return rows.map((row) => {
    const candidate = row.player.values[context.format];
    return {
      ...row,
      // Missing is deliberately null in retained provider identity rows, never
      // undefined or zero. Zero interpretation belongs only to calculations.
      marketValue: normalizeMarketValue(candidate),
    };
  });
}
async function persistSnapshot(client: QueryClient, context: MarketValueContext, asOf: string, rows: ResolvedPlayer[]): Promise<{ id: string; accepted: number; counts: Record<string, number> }> {
  // valuesAsOf, rather than retrieval time or content, is the provider's immutable
  // observation identity. This intentionally retains A→B→A when each run has a
  // distinct provider timestamp, even if the numeric values happen to match.
  const id = marketValueSnapshotIdentity(context.contextKey, asOf);
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM market_value_snapshots
      WHERE provider = $1 AND context_key = $2 AND context->>'providerValueAsOf' = $3 LIMIT 1`,
    [PROVIDER, context.contextKey, asOf],
  );
  const selected = selectedValueRows(rows, context);
  const counts = {
    returned: rows.length,
    valued: selected.filter((row) => row.marketValue !== null).length,
    resolved: rows.filter((row) => row.status === "RESOLVED").length,
    unresolved: rows.filter((row) => row.status === "UNRESOLVED").length,
    ambiguous: rows.filter((row) => row.status === "AMBIGUOUS").length,
    missingValues: selected.filter((row) => row.marketValue === null).length,
  };
  if (existing.rows[0]) {
    // Provider value runs are immutable, but canonical identity may have been
    // bootstrapped since retrieval (including by another league). Reconcile
    // identity only; never replace stored values or their provider provenance.
    for (const row of rows) {
      await client.query(
        `UPDATE market_value_snapshot_players
            SET canonical_player_id = $3, resolution_status = $4,
                resolution_metadata = $5::jsonb
          WHERE snapshot_id = $1 AND provider_player_id = $2`,
        [existing.rows[0].id, row.player.providerPlayerId, row.canonicalPlayerId, row.status,
          JSON.stringify({ matchedBy: row.canonicalPlayerId ? "sleeper_id" : null, ambiguousCanonicalPlayerId: row.ambiguousCanonicalPlayerId })],
      );
    }
    await client.query("UPDATE market_value_snapshots SET last_observed_at = NOW(), updated_at = NOW() WHERE id = $1", [existing.rows[0].id]);
    return { id: existing.rows[0].id, accepted: counts.valued, counts };
  }
  const snapshotContext = { ...context, providerValueAsOf: asOf };
  await client.query(
    `INSERT INTO market_value_snapshots (id, provider, context_key, season, provider_version, context, content_hash)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [id, PROVIDER, context.contextKey, context.season, context.version, JSON.stringify(snapshotContext), hash({ providerValueAsOf: asOf })],
  );
  for (const row of selected) {
    await client.query(
      `INSERT INTO market_value_snapshot_players
        (id, snapshot_id, canonical_player_id, provider_player_id, market_value, resolution_status, resolution_metadata, raw_metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
       [playerRowId(id, row.player.providerPlayerId), id, row.canonicalPlayerId, row.player.providerPlayerId, row.marketValue, row.status, JSON.stringify({ matchedBy: row.canonicalPlayerId ? "sleeper_id" : null, ambiguousCanonicalPlayerId: row.ambiguousCanonicalPlayerId }), JSON.stringify({ player: { id: row.player.providerPlayerId, name: row.player.displayName, team: row.player.team, position: row.player.position }, format: context.format, providerValueAsOf: asOf, missingSelectedFormatValue: row.marketValue === null })],
    );
  }
  return { id, accepted: counts.valued, counts };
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
      const failed = await client.query<RunRow>(`SELECT id, status, started_at, completed_at, records_fetched, records_accepted, counts, warnings, error, retry_after_seconds FROM market_value_sync_runs WHERE league_id = $1 AND provider = $2 AND context_key = $3 ORDER BY started_at DESC, id DESC LIMIT 1`, [leagueId, PROVIDER, `unsupported:${leagueId}`]);
      const latestAttempt = failed.rows[0] ? responseRun(failed.rows[0]) : null;
      return { provider: PROVIDER, context: null, snapshotId: null, snapshotVersion: null, providerValueAsOf: null, retrievedAt: null, lastObservedAt: null, lastSuccessfulRetrieval: null, latestAttempt, latestFailure: latestAttempt?.status === "FAILED" ? latestAttempt : null, status: "UNSUPPORTED", isStale: true, staleReason: latestAttempt?.error ?? "Persisted league settings are not supported by Stats Guy.", coverage: await coverage(overview, undefined), warnings: resolved.reasons };
    }
    const context = resolved.context;
    const snapshots = await client.query<SnapshotRow>(`SELECT id, provider_version, retrieved_at, last_observed_at, context FROM market_value_snapshots WHERE provider = $1 AND context_key = $2 ORDER BY last_observed_at DESC, id DESC LIMIT 1`, [PROVIDER, context.contextKey]);
    const snapshot = snapshots.rows[0] ?? null;
    let adapted: PersistedMarketValueAdaptation = {
      values: new Map(),
      providerValues: new Map(),
      ambiguousCanonicalIds: new Set(),
      duplicateCanonicalIds: new Set(),
      invalidCanonicalIds: new Set(),
    };
    if (snapshot) {
      const players = await client.query<PersistedMarketValueRow>("SELECT canonical_player_id, provider_player_id, market_value, resolution_status, resolution_metadata, raw_metadata FROM market_value_snapshot_players WHERE snapshot_id = $1", [snapshot.id]);
      adapted = adaptPersistedMarketValueRows(await projectMarketSnapshotIdentities(client, players.rows), context);
    }
    const attempts = await client.query<RunRow>(`SELECT id, status, started_at, completed_at, records_fetched, records_accepted, counts, warnings, error, retry_after_seconds FROM market_value_sync_runs WHERE league_id = $1 AND provider = $2 AND context_key = $3 ORDER BY started_at DESC, id DESC`, [leagueId, PROVIDER, context.contextKey]);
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
export async function syncMarketValues(userId: string, leagueId: string, options: { fetchPlayers?: (context: MarketValueContext) => Promise<MarketValueProviderResult>; fetchIdentityCatalog?: () => Promise<SleeperPlayerCatalog> } = {}): Promise<MarketValueMetadata> {
  const started = Date.now();
  logger.info({ leagueId }, "[statsguy] sync requested");
  const client = await pool.connect(); let locked = false; let released = false; let run: string | null = null; let committed = false;
  const release = async () => { if (locked) await releaseBulkLock(client); client.release(); released = true; };
  try {
    const resolved = await currentContext(client, userId, leagueId);
    if (!resolved.context) { await insertRun(client, runId(), leagueId, null, "Persisted league settings are not supported by Stats Guy."); await release(); return getMarketValueMetadata(userId, leagueId); }
    const context = resolved.context;
    locked = await acquireBulkLock(client);
    if (!locked) {
      logger.info({ leagueId }, "[statsguy] sync skipped; another request is running");
      throw new LeagueDomainError("A Stats Guy bulk market-value synchronization is already running.", 409, "MARKET_VALUE_SYNC_IN_PROGRESS");
    }
    await recoverRuns(client); await assertBulkCooldown(client);
    run = runId(); await insertRun(client, run, leagueId, context);
    logger.info({ leagueId, runId: run }, "[statsguy] sync started");
    // Only bootstrap authoritative identities already retained by this league.
    // Fetch outside the acceptance transaction; never infer identity by name.
    const identityIds = await getLeagueSleeperIdentityIds(client, leagueId);
    const missingIdentities = await client.query(
      `SELECT id FROM unnest($1::text[]) AS requested(id)
        WHERE NOT EXISTS (SELECT 1 FROM player_provider_ids p
          WHERE p.provider = 'sleeper' AND p.provider_player_id = requested.id)`,
      [identityIds],
    );
    const identityCatalog = missingIdentities.rows.length
      ? await (options.fetchIdentityCatalog ?? fetchSleeperPlayerCatalog)()
      : new Map();
    const fetched = await (options.fetchPlayers ?? statsGuyMarketValueProvider.fetchPlayers)(context);
    if (!fetched.ok) {
      await finishRun(client, run, "FAILED", {
        recordsFetched: 0,
        recordsAccepted: 0,
        error: fetched.error.message,
        retryAfterSeconds: fetched.error.code === "RATE_LIMITED"
          ? fetched.error.retryAfterSeconds ?? null
          : null,
      });
      logger.warn({ leagueId, durationMs: Date.now() - started, error: fetched.error.message }, "[statsguy] sync failed; previous values retained");
      await release(); return getMarketValueMetadata(userId, leagueId);
    }
    await client.query("BEGIN");
    const current = await currentContext(client, userId, leagueId);
    if (!current.context || current.context.contextKey !== context.contextKey) {
      await client.query("ROLLBACK");
      await finishRun(client, run, "FAILED", { recordsFetched: fetched.dataset.values.length, recordsAccepted: 0, error: "Persisted league settings changed while Stats Guy values were being retrieved." });
      await release(); return getMarketValueMetadata(userId, leagueId);
    }
    const selectedProviderValues = fetched.dataset.values.filter((player) => {
      const value = player.values[context.format];
      return isSafeMarketValue(value);
    }).length;
    if (selectedProviderValues === 0) {
      // No snapshot may be created for an empty selected format. End the
      // acceptance transaction before recording the terminal failed attempt.
      await client.query("ROLLBACK");
      await finishRun(client, run, "FAILED", {
        recordsFetched: fetched.dataset.values.length,
        recordsAccepted: 0,
        counts: {
          returned: fetched.dataset.values.length,
          valued: 0,
          resolved: 0,
          unresolved: 0,
          ambiguous: 0,
          missingValues: fetched.dataset.values.length,
        },
        warnings: ["Stats Guy returned no numeric values for this compatible format."],
        error: "Stats Guy returned no numeric values for the selected market-value format. Existing persisted values were preserved.",
      });
      await release(); return getMarketValueMetadata(userId, leagueId);
    }
    if (identityIds.length) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('sleeper-player-identity-population'))");
      await populateSleeperPlayerIdentities(identityCatalog, { providerPlayerIds: identityIds, leagueId, client });
    }
    const rows = await resolvePlayers(client, fetched.dataset.values);
    const persisted = await persistSnapshot(client, context, fetched.dataset.valuesAsOf[context.format], rows);
    const warnings = [
      ...(persisted.counts.unresolved ? ["Some Stats Guy Sleeper IDs are not mapped to canonical players."] : []),
      ...(persisted.counts.ambiguous ? ["Multiple Stats Guy Sleeper IDs map to the same canonical player; those values were excluded."] : []),
      ...(persisted.counts.missingValues ? [`${persisted.counts.missingValues} Stats Guy player record(s) have no value for the selected format and were excluded from rankings values.`] : []),
    ];
    await finishRun(client, run, warnings.length ? "PARTIAL" : "SUCCESS", { snapshotId: persisted.id, recordsFetched: fetched.dataset.values.length, recordsAccepted: persisted.accepted, counts: persisted.counts, warnings });
    await client.query("COMMIT"); committed = true;
    logger.info({ leagueId, durationMs: Date.now() - started, recordsFetched: fetched.dataset.values.length, recordsAccepted: persisted.accepted }, "[statsguy] sync completed");
    await release(); return getMarketValueMetadata(userId, leagueId);
  } catch (error) {
    if (!committed) await client.query("ROLLBACK").catch(() => undefined);
    if (run && !committed) await finishRun(client, run, "FAILED", { error: "Market-value synchronization failed. Existing persisted values were preserved." }).catch(() => undefined);
    logger.error({ err: error, leagueId, durationMs: Date.now() - started }, "[statsguy] market-value synchronization failed");
    throw error;
  } finally { if (!released) { if (locked) await releaseBulkLock(client); client.release(); } }
}
/** Read-only provider-neutral adapter used by the locked Power Rankings engine. */
export async function getPersistedMarketValuesForPowerRankings(userId: string, leagueId: string, overview: Awaited<ReturnType<typeof getLeagueOverview>>): Promise<{ values: ReadonlyMap<string, number> | undefined; positions: ReadonlyMap<string, string>; metadata: MarketValueMetadata }> {
  const metadata = await getMarketValueMetadata(userId, leagueId, { overview });
  if (!metadata.context || !metadata.snapshotId) return { values: undefined, positions: new Map(), metadata };
  const result = await pool.query<PersistedMarketValueRow & { canonical_position: string | null }>(
    `SELECT v.canonical_player_id, v.provider_player_id, v.market_value, v.resolution_status, v.resolution_metadata,
            v.raw_metadata, p.position AS canonical_position
       FROM market_value_snapshot_players v
       LEFT JOIN canonical_players p ON p.id = v.canonical_player_id
      WHERE v.snapshot_id = $1`,
    [metadata.snapshotId],
  );
  // Only identities accepted by the same calculation adapter may enter the
  // replacement pool. Canonical metadata supplies positions beyond the league rosters.
  const projected = await projectMarketSnapshotIdentities(pool, result.rows);
  const values = adaptPersistedMarketValueRows(projected, metadata.context).values;
  const positions = new Map<string, string>();
  for (const row of projected) {
    const id = row.canonical_player_id;
    if (id && values.has(id)) {
      // A newly projected row did not have a canonical at snapshot capture.
      const position = row.canonical_position;
      if (position) positions.set(id, position.trim().toUpperCase());
    }
  }
  return { values, positions, metadata };
}