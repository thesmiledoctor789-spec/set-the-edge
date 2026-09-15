import { createHash, randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { pool } from "@workspace/db";
import {
  fetchFantasyCalcValues,
  type FantasyCalcFetchResult,
  type FantasyCalcRequestContext,
  type FantasyCalcValueRow,
} from "./fantasyCalcClient";
import { resolveFantasyCalcContext } from "./fantasyCalcContext";
import { authorizeLeague } from "./leagueFoundation";
import { getLeagueOverview } from "./leagueOverview";
import { LeagueDomainError } from "./leagueErrors";
import { logger } from "./logger";
import { normalizeAlias } from "./playerIdentity";

const PROVIDER = "fantasycalc";
const RATE_LIMIT_MS = 60 * 60 * 1000;
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const RUNNING_TIMEOUT_MS = 10 * 60 * 1000;

type QueryClient = Pick<PoolClient, "query">;
type ResolutionStatus = "RESOLVED" | "UNRESOLVED" | "AMBIGUOUS";

interface ResolvedRow {
  row: FantasyCalcValueRow;
  canonicalPlayerId: string | null;
  status: ResolutionStatus;
  matchedBy: "fantasycalc_id" | "external_id" | "controlled_alias" | null;
  candidates: Array<{ canonicalPlayerId: string; displayName: string }>;
}

export interface MarketValueCoverage {
  activeRosterPlayers: number;
  activeCanonicalPlayers: number;
  valuedActiveCanonicalPlayers: number;
  missingActiveCanonicalPlayers: number;
  unresolvedActivePlayers: number;
  ambiguousActivePlayers: number;
  excludedInactivePlayers: number;
  excludedPickRows: number;
  missingCanonicalPlayerIds: string[];
  unresolvedActiveProviderPlayerIds: string[];
  ambiguousActiveProviderPlayerIds: string[];
}

export interface MarketValueAttempt {
  id: string;
  status: "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED";
  startedAt: string;
  completedAt: string | null;
  recordsFetched: number | null;
  recordsAccepted: number | null;
  counts: Record<string, number>;
  warnings: string[];
  error: string | null;
  retryAfterSeconds: number | null;
}

export interface MarketValueMetadata {
  provider: "fantasycalc";
  context: FantasyCalcRequestContext | null;
  snapshotId: string | null;
  snapshotVersion: string | null;
  retrievedAt: string | null;
  lastObservedAt: string | null;
  lastSuccessfulRetrieval: string | null;
  latestAttempt: MarketValueAttempt | null;
  latestFailure: MarketValueAttempt | null;
  status: "AVAILABLE" | "STALE" | "UNAVAILABLE" | "UNSUPPORTED";
  isStale: boolean;
  staleReason: string | null;
  coverage: MarketValueCoverage;
  warnings: string[];
}

interface SnapshotRow extends QueryResultRow {
  id: string;
  provider_version: string;
  retrieved_at: Date | string;
  last_observed_at: Date | string;
}

interface RunRow extends QueryResultRow {
  id: string;
  status: MarketValueAttempt["status"];
  started_at: Date | string;
  completed_at: Date | string | null;
  records_fetched: number | null;
  records_accepted: number | null;
  counts: unknown;
  warnings: unknown;
  error: string | null;
  retry_after_seconds: number | null;
}

function stableJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableJson);
  if (!value || typeof value !== "object") return value;
  return Object.keys(value as Record<string, unknown>)
    .sort()
    .reduce<Record<string, unknown>>((output, key) => {
      output[key] = stableJson((value as Record<string, unknown>)[key]);
      return output;
    }, {});
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(stableJson(value))).digest("hex");
}

function snapshotId(contextKey: string, contentHash: string): string {
  return `mvs_${hash(`${contextKey}\u0000${contentHash}`).slice(0, 32)}`;
}

/**
 * The upstream current-values query has no season/version parameter. Keeping
 * those local aliases out of the provider key prevents format aliases from
 * bypassing the documented one-hour retrieval limit.
 */
function providerRequestKey(context: FantasyCalcRequestContext): string {
  // This intentionally mirrors the migration backfill expression. These are
  // closed, documented request parameters rather than user-provided values.
  return [
    PROVIDER,
    String(context.isDynasty),
    context.numQbs,
    context.numTeams,
    context.ppr,
    context.tep,
  ].join(":");
}

function runId(): string {
  return `mvr_${randomUUID().replace(/-/g, "")}`;
}

function playerRowId(snapshot: string, providerPlayerId: string): string {
  return `mvsp_${hash(`${snapshot}\u0000${providerPlayerId}`).slice(0, 32)}`;
}

function mappingId(canonicalPlayerId: string, providerPlayerId: string): string {
  return `ppi_${hash(`${PROVIDER}\u0000${canonicalPlayerId}\u0000${providerPlayerId}`).slice(0, 32)}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function iso(value: Date | string | null | undefined): string | null {
  return value == null ? null : new Date(value).toISOString();
}

function counts(value: unknown): Record<string, number> {
  if (!isObject(value)) return {};
  return Object.entries(value).reduce<Record<string, number>>((result, [key, item]) => {
    if (typeof item === "number" && Number.isFinite(item)) result[key] = item;
    return result;
  }, {});
}

function warningList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function runResponse(row: RunRow): MarketValueAttempt {
  return {
    id: row.id,
    status: row.status,
    startedAt: new Date(row.started_at).toISOString(),
    completedAt: iso(row.completed_at),
    recordsFetched: row.records_fetched === null ? null : Number(row.records_fetched),
    recordsAccepted: row.records_accepted === null ? null : Number(row.records_accepted),
    counts: counts(row.counts),
    warnings: warningList(row.warnings),
    error: row.error,
    retryAfterSeconds:
      row.retry_after_seconds === null ? null : Number(row.retry_after_seconds),
  };
}

function emptyCoverage(): MarketValueCoverage {
  return {
    activeRosterPlayers: 0,
    activeCanonicalPlayers: 0,
    valuedActiveCanonicalPlayers: 0,
    missingActiveCanonicalPlayers: 0,
    unresolvedActivePlayers: 0,
    ambiguousActivePlayers: 0,
    excludedInactivePlayers: 0,
    excludedPickRows: 0,
    missingCanonicalPlayerIds: [],
    unresolvedActiveProviderPlayerIds: [],
    ambiguousActiveProviderPlayerIds: [],
  };
}

/**
 * Resolves only existing controlled identity evidence. In contrast to the
 * legacy resolver, this never considers a canonical display-name match.
 */
async function resolveFantasyCalcRow(
  client: QueryClient,
  row: FantasyCalcValueRow,
): Promise<ResolvedRow> {
  const providerPlayerId = String(row.player.id);
  const mapped = await client.query<{ canonical_player_id: string }>(
    `SELECT canonical_player_id
       FROM player_provider_ids
      WHERE provider = $1 AND provider_player_id = $2 AND is_active = TRUE`,
    [PROVIDER, providerPlayerId],
  );
  if (mapped.rowCount === 1) {
    return {
      row, canonicalPlayerId: mapped.rows[0]!.canonical_player_id, status: "RESOLVED",
      matchedBy: "fantasycalc_id", candidates: [],
    };
  }

  const externalIds = [
    ["sleeper", row.player.sleeperId],
    ["espn", row.player.espnId],
  ].filter((entry): entry is [string, string] =>
    typeof entry[1] === "string" && entry[1].trim().length > 0,
  );
  if (externalIds.length > 0) {
    const crosswalk = await client.query<{ canonical_player_id: string; display_name: string }>(
      `SELECT DISTINCT ppi.canonical_player_id, cp.display_name
         FROM player_provider_ids ppi
         JOIN canonical_players cp ON cp.id = ppi.canonical_player_id
         JOIN jsonb_to_recordset($1::jsonb) AS requested(provider text, provider_player_id text)
           ON requested.provider = ppi.provider
          AND requested.provider_player_id = ppi.provider_player_id
        WHERE ppi.is_active = TRUE
        ORDER BY ppi.canonical_player_id`,
      [JSON.stringify(externalIds.map(([provider, provider_player_id]) => ({ provider, provider_player_id })))],
    );
    if (crosswalk.rowCount === 1) {
      return {
        row, canonicalPlayerId: crosswalk.rows[0]!.canonical_player_id, status: "RESOLVED",
        matchedBy: "external_id", candidates: [],
      };
    }
    if ((crosswalk.rowCount ?? 0) > 1) {
      return {
        row, canonicalPlayerId: null, status: "AMBIGUOUS", matchedBy: null,
        candidates: crosswalk.rows.map((candidate) => ({
          canonicalPlayerId: candidate.canonical_player_id, displayName: candidate.display_name,
        })),
      };
    }
  }

  // An alias can be trusted only when it was deliberately controlled for this
  // provider (or globally) and strong independent position/team evidence agrees.
  const alias = normalizeAlias(row.player.name);
  // An external ID that did not crosswalk is contrary evidence, not a reason
  // to fall through to a same-name alias. Only an explicitly reviewed
  // FantasyCalc alias, with no supplied unresolved external IDs, can use this
  // controlled fallback.
  if (externalIds.length > 0) {
    return { row, canonicalPlayerId: null, status: "UNRESOLVED", matchedBy: null, candidates: [] };
  }
  const aliases = await client.query<{ canonical_player_id: string; display_name: string }>(
    `SELECT DISTINCT a.canonical_player_id, cp.display_name
       FROM player_aliases a
       JOIN canonical_players cp ON cp.id = a.canonical_player_id
      WHERE a.normalized_alias = $1
        AND a.provider = $2
        AND cp.position = $3
      ORDER BY a.canonical_player_id`,
    [alias, PROVIDER, row.player.position],
  );
  if (aliases.rowCount === 1) {
    return {
      row, canonicalPlayerId: aliases.rows[0]!.canonical_player_id, status: "RESOLVED",
      matchedBy: "controlled_alias", candidates: [],
    };
  }
  if ((aliases.rowCount ?? 0) > 1) {
    return {
      row, canonicalPlayerId: null, status: "AMBIGUOUS", matchedBy: null,
      candidates: aliases.rows.map((candidate) => ({
        canonicalPlayerId: candidate.canonical_player_id, displayName: candidate.display_name,
      })),
    };
  }
  return { row, canonicalPlayerId: null, status: "UNRESOLVED", matchedBy: null, candidates: [] };
}

async function resolveRows(client: QueryClient, rows: FantasyCalcValueRow[]): Promise<ResolvedRow[]> {
  const output: ResolvedRow[] = [];
  for (const row of [...rows].sort((a, b) => a.player.id - b.player.id)) {
    if (row.player.position === "PICK") {
      output.push({
        row, canonicalPlayerId: null, status: "UNRESOLVED", matchedBy: null, candidates: [],
      });
    } else {
      output.push(await resolveFantasyCalcRow(client, row));
    }
  }
  // A provider can expose multiple IDs for a person. Until an explicit,
  // one-to-one FantasyCalc mapping makes that relationship authoritative, two
  // source identities resolving to one canonical player are unsafe: selecting
  // either value would be last-write-wins. Retain both rows but fail closed.
  const byCanonical = new Map<string, ResolvedRow[]>();
  for (const item of output) {
    if (item.status !== "RESOLVED" || !item.canonicalPlayerId) continue;
    const group = byCanonical.get(item.canonicalPlayerId) ?? [];
    group.push(item);
    byCanonical.set(item.canonicalPlayerId, group);
  }
  for (const group of byCanonical.values()) {
    if (group.length < 2) continue;
    for (const item of group) {
      item.canonicalPlayerId = null;
      item.status = "AMBIGUOUS";
      item.matchedBy = null;
      item.candidates = [];
    }
  }
  return output;
}

async function serializeFantasyCalcIdentityAcceptance(client: QueryClient): Promise<void> {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext($1))",
    [`${PROVIDER}:identity-acceptance`],
  );
}

/**
 * An existing FC identity can be inserted by another context while this
 * request is in flight. Recheck under the transaction-wide identity lock and
 * use a conflict-conditional insert, so a differing canonical identity is
 * persisted as ambiguous rather than as a false C2 association.
 */
async function revalidateFantasyCalcMappings(
  client: QueryClient,
  rows: ResolvedRow[],
): Promise<void> {
  for (const item of rows) {
    if (item.status !== "RESOLVED" || !item.canonicalPlayerId) continue;
    const providerPlayerId = String(item.row.player.id);
    const expected = item.canonicalPlayerId;
    const accepted = await client.query<{ canonical_player_id: string }>(
      `INSERT INTO player_provider_ids
        (id, canonical_player_id, provider, provider_player_id, is_active)
       VALUES ($1, $2, $3, $4, TRUE)
       ON CONFLICT (provider, provider_player_id) DO UPDATE
         SET updated_at = NOW()
       WHERE player_provider_ids.canonical_player_id = EXCLUDED.canonical_player_id
       RETURNING canonical_player_id`,
      [mappingId(expected, providerPlayerId), expected, PROVIDER, providerPlayerId],
    );
    if (accepted.rows[0]?.canonical_player_id !== expected) {
      item.canonicalPlayerId = null;
      item.status = "AMBIGUOUS";
      item.matchedBy = null;
      item.candidates = [];
    }
  }
}

function contentHash(rows: ResolvedRow[]): string {
  return hash(rows.map((entry) => ({
    providerPlayerId: String(entry.row.player.id),
    canonicalPlayerId: entry.canonicalPlayerId,
    value: entry.row.value,
    status: entry.status,
  })));
}

async function acquireContextLock(client: QueryClient, contextKey: string): Promise<boolean> {
  const result = await client.query<{ locked: boolean }>(
    "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
    [`${PROVIDER}:${contextKey}`],
  );
  return result.rows[0]?.locked === true;
}

async function releaseContextLock(client: QueryClient, contextKey: string): Promise<void> {
  await client.query(
    "SELECT pg_advisory_unlock(hashtext($1))",
    [`${PROVIDER}:${contextKey}`],
  ).catch(() => undefined);
}

async function failExpiredRuns(client: QueryClient, requestKey: string): Promise<void> {
  await client.query(
    `UPDATE market_value_sync_runs
        SET status = 'FAILED', completed_at = NOW(),
            error = COALESCE(error, 'Market-value synchronization lease expired'),
            warnings = CASE WHEN jsonb_typeof(warnings) = 'array'
              THEN warnings || '["Recovered stale RUNNING market-value synchronization"]'::jsonb
              ELSE '["Recovered stale RUNNING market-value synchronization"]'::jsonb END,
            updated_at = NOW()
      WHERE provider = $1 AND request_key = $2 AND status = 'RUNNING'
        AND started_at < NOW() - ($3::text || ' milliseconds')::interval`,
    [PROVIDER, requestKey, String(RUNNING_TIMEOUT_MS)],
  );
}

async function assertRateAllowed(client: QueryClient, requestKey: string): Promise<void> {
  const previous = await client.query<{ started_at: Date | string; retry_after_seconds: number | null }>(
    `SELECT started_at, retry_after_seconds
       FROM market_value_sync_runs
      WHERE provider = $1 AND request_key = $2
      ORDER BY started_at DESC, id DESC
      LIMIT 1`,
    [PROVIDER, requestKey],
  );
  const row = previous.rows[0];
  if (!row) return;
  const elapsed = Date.now() - new Date(row.started_at).getTime();
  const waitMs = Math.max(RATE_LIMIT_MS, (Number(row.retry_after_seconds) || 0) * 1000);
  if (elapsed < waitMs) {
    throw new LeagueDomainError(
      "FantasyCalc values for this exact format were requested recently. Try again after the provider cache interval.",
      429,
      "MARKET_VALUE_RATE_LIMITED",
      { retryAfterSeconds: Math.ceil((waitMs - elapsed) / 1000) },
    );
  }
}

async function insertRun(
  client: QueryClient, id: string, leagueId: string, context: FantasyCalcRequestContext | null,
  error?: string,
): Promise<void> {
  await client.query(
    `INSERT INTO market_value_sync_runs
      (id, league_id, provider, context_key, request_key, season, context, status, completed_at, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $8 = 'FAILED' THEN NOW() ELSE NULL END, $9)`,
    [
      id, leagueId, PROVIDER, context?.contextKey ?? `unsupported:${leagueId}`,
      context ? providerRequestKey(context) : `unsupported:${leagueId}`,
      context?.season ?? null, context ? JSON.stringify(context) : null,
      error ? "FAILED" : "RUNNING", error ?? null,
    ],
  );
}

async function finalizeRun(
  client: QueryClient, id: string, status: MarketValueAttempt["status"], input: {
    snapshotId?: string | null; recordsFetched?: number | null; recordsAccepted?: number | null;
    counts?: Record<string, number>; warnings?: string[]; error?: string | null; retryAfterSeconds?: number | null;
  },
): Promise<void> {
  await client.query(
    `UPDATE market_value_sync_runs
        SET status = $1, completed_at = NOW(), snapshot_id = $2,
            records_fetched = $3, records_accepted = $4, counts = $5::jsonb,
            warnings = $6::jsonb, error = $7, retry_after_seconds = $8, updated_at = NOW()
      WHERE id = $9 AND status = 'RUNNING'`,
    [status, input.snapshotId ?? null, input.recordsFetched ?? null, input.recordsAccepted ?? null,
      JSON.stringify(input.counts ?? {}), JSON.stringify(input.warnings ?? []), input.error ?? null,
      input.retryAfterSeconds ?? null, id],
  );
}

async function loadCurrentContext(client: QueryClient, userId: string, leagueId: string) {
  await authorizeLeague(client as PoolClient, userId, leagueId);
  const result = await client.query(
    `SELECT l.season, s.ppr_value, s.team_count, s.qb_slots, s.superflex, s.values
       FROM leagues l
       JOIN LATERAL (
         SELECT * FROM league_settings_versions
          WHERE league_id = l.id ORDER BY revision DESC LIMIT 1
       ) s ON TRUE
      WHERE l.id = $1`,
    [leagueId],
  );
  const row = result.rows[0];
  return resolveFantasyCalcContext({
    league: {
      season: row?.season,
      settings: {
        pprValue: row?.ppr_value === null ? null : finite(row?.ppr_value),
        teamCount: finite(row?.team_count),
        qbSlots: finite(row?.qb_slots),
        superflex: row?.superflex === true,
        values: row?.values,
      },
    },
  });
}

async function persistSnapshot(
  client: QueryClient, context: FantasyCalcRequestContext, rows: ResolvedRow[],
): Promise<{ id: string; accepted: number; counts: Record<string, number> }> {
  const digest = contentHash(rows);
  const id = snapshotId(context.contextKey, digest);
  const counts = {
    returned: rows.length,
    valued: rows.filter((item) => item.row.player.position !== "PICK").length,
    resolved: rows.filter((item) => item.status === "RESOLVED").length,
    unresolved: rows.filter((item) => item.status === "UNRESOLVED" && item.row.player.position !== "PICK").length,
    ambiguous: rows.filter((item) => item.status === "AMBIGUOUS").length,
    picks: rows.filter((item) => item.row.player.position === "PICK").length,
  };
  await client.query(
    `INSERT INTO market_value_snapshots
      (id, provider, context_key, season, provider_version, context, content_hash)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
     ON CONFLICT (provider, context_key, content_hash)
     DO UPDATE SET last_observed_at = NOW(), updated_at = NOW()`,
    [id, PROVIDER, context.contextKey, context.season, context.version, JSON.stringify(context), digest],
  );
  for (const item of rows) {
    const providerPlayerId = String(item.row.player.id);
    await client.query(
      `INSERT INTO market_value_snapshot_players
        (id, snapshot_id, canonical_player_id, provider_player_id, market_value,
         resolution_status, resolution_metadata, raw_metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)
       ON CONFLICT (snapshot_id, provider_player_id) DO NOTHING`,
      [
        playerRowId(id, providerPlayerId), id, item.canonicalPlayerId, providerPlayerId,
        item.row.player.position === "PICK" ? null : item.row.value, item.status,
        JSON.stringify({
          matchedBy: item.matchedBy,
          candidates: item.candidates,
        }),
        JSON.stringify({ player: item.row.player }),
      ],
    );
  }
  return { id, accepted: counts.valued, counts };
}

function retryAfterSeconds(result: FantasyCalcFetchResult): number | null {
  if (result.ok || result.error.code !== "RATE_LIMITED") return null;
  // The client intentionally owns transport-header interpretation. Retain a
  // future typed retry hint without depending on undocumented provider fields.
  const candidate = (result.error as unknown as { retryAfterSeconds?: unknown }).retryAfterSeconds;
  return typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate > 0
    ? candidate : null;
}

export async function syncFantasyCalcMarketValues(
  userId: string,
  leagueId: string,
  options: { fetchValues?: (context: FantasyCalcRequestContext) => Promise<FantasyCalcFetchResult> } = {},
): Promise<MarketValueMetadata> {
  const client = await pool.connect();
  let requestKey: string | null = null;
  let createdRun: string | null = null;
  let releasedForResponse = false;
  const releaseForResponse = async (): Promise<void> => {
    if (requestKey) await releaseContextLock(client, requestKey);
    client.release();
    releasedForResponse = true;
  };
  try {
    const resolution = await loadCurrentContext(client, userId, leagueId);
    if (!resolution.context) {
      const id = runId();
      await insertRun(client, id, leagueId, null, "Persisted league settings are not supported by FantasyCalc.");
      await releaseForResponse();
      return getMarketValueMetadata(userId, leagueId);
    }
    const context = resolution.context;
    requestKey = providerRequestKey(context);
    if (!(await acquireContextLock(client, requestKey))) {
      throw new LeagueDomainError(
        "A market-value synchronization is already running for this format.",
        409,
        "MARKET_VALUE_SYNC_IN_PROGRESS",
      );
    }
    await failExpiredRuns(client, requestKey);
    await assertRateAllowed(client, requestKey);
    createdRun = runId();
    await insertRun(client, createdRun, leagueId, context);
    const fetchValues = options.fetchValues ?? fetchFantasyCalcValues;
    const result = await fetchValues(context);
    if (!result.ok) {
      await finalizeRun(client, createdRun, "FAILED", {
        recordsFetched: 0, recordsAccepted: 0, error: result.error.message,
        retryAfterSeconds: retryAfterSeconds(result),
      });
      await releaseForResponse();
      return getMarketValueMetadata(userId, leagueId);
    }
    await client.query("BEGIN");
    // Settings can change while the provider request is in flight. A fetched
    // format is reusable only for its original context, never relabeled as the
    // newly selected league context.
    const current = await loadCurrentContext(client, userId, leagueId);
    if (!current.context || current.context.contextKey !== context.contextKey) {
      await client.query("ROLLBACK");
      await finalizeRun(client, createdRun, "FAILED", {
        recordsFetched: result.rows.length, recordsAccepted: 0,
        error: "Persisted league settings changed while FantasyCalc values were being retrieved.",
      });
      await releaseForResponse();
      return getMarketValueMetadata(userId, leagueId);
    }
    await serializeFantasyCalcIdentityAcceptance(client);
    const resolved = await resolveRows(client, result.rows);
    await revalidateFantasyCalcMappings(client, resolved);
    const persisted = await persistSnapshot(client, context, resolved);
    const warnings = persisted.counts.unresolved || persisted.counts.ambiguous
      ? ["Some FantasyCalc players could not be safely mapped to canonical players."]
      : [];
    await finalizeRun(client, createdRun, warnings.length ? "PARTIAL" : "SUCCESS", {
      snapshotId: persisted.id, recordsFetched: result.rows.length,
      recordsAccepted: persisted.accepted, counts: persisted.counts, warnings,
    });
    await client.query("COMMIT");
    await releaseForResponse();
    return getMarketValueMetadata(userId, leagueId);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (createdRun) {
      await finalizeRun(client, createdRun, "FAILED", {
        error: "Market-value synchronization failed. Existing persisted values were preserved.",
      }).catch(() => undefined);
    }
    logger.error({ err: error, leagueId }, "[fantasycalc] market-value synchronization failed");
    throw error;
  } finally {
    if (!releasedForResponse) {
      if (requestKey) await releaseContextLock(client, requestKey);
      client.release();
    }
  }
}

async function rosterCoverage(
  overview: Awaited<ReturnType<typeof getLeagueOverview>>,
  values: ReadonlyMap<string, number>,
  snapshotPickCount: number,
): Promise<MarketValueCoverage> {
  const coverage = emptyCoverage();
  coverage.excludedPickRows = snapshotPickCount;
  const canonical = new Set<string>();
  for (const roster of overview.rosters) {
    for (const player of roster.players) {
      if (player.rosterStatus === "IR" || player.rosterStatus === "TAXI") {
        coverage.excludedInactivePlayers += 1;
        continue;
      }
      coverage.activeRosterPlayers += 1;
      if (
        typeof player.canonicalPlayerId !== "string" ||
        player.canonicalPlayerId.trim().length === 0
      ) {
        const providerId =
          typeof player.providerPlayerId === "string" && player.providerPlayerId.trim()
            ? player.providerPlayerId
            : null;
        if (player.resolutionStatus === "AMBIGUOUS") {
          coverage.ambiguousActivePlayers += 1;
          if (providerId) coverage.ambiguousActiveProviderPlayerIds.push(providerId);
        } else {
          coverage.unresolvedActivePlayers += 1;
          if (providerId) coverage.unresolvedActiveProviderPlayerIds.push(providerId);
        }
        continue;
      }
      canonical.add(player.canonicalPlayerId);
    }
  }
  coverage.activeCanonicalPlayers = canonical.size;
  for (const playerId of canonical) {
    if (values.has(playerId)) coverage.valuedActiveCanonicalPlayers += 1;
    else {
      coverage.missingActiveCanonicalPlayers += 1;
      coverage.missingCanonicalPlayerIds.push(playerId);
    }
  }
  coverage.missingCanonicalPlayerIds.sort();
  coverage.unresolvedActiveProviderPlayerIds.sort();
  coverage.ambiguousActiveProviderPlayerIds.sort();
  return coverage;
}

export async function getMarketValueMetadata(
  userId: string,
  leagueId: string,
  options: { client?: PoolClient; overview?: Awaited<ReturnType<typeof getLeagueOverview>> } = {},
): Promise<MarketValueMetadata> {
  const overview = options.overview ?? await getLeagueOverview(userId, leagueId);
  const ownedClient = options.client ? null : await pool.connect();
  const client = options.client ?? ownedClient!;
  try {
    // An overview supplied by Power Rankings is one authorized projection.
    // Resolve context from that same projection; mixing a newer settings read
    // with an older overview would feed incompatible values to the engine.
    const resolution = resolveFantasyCalcContext(overview);
    if (!resolution.context) {
      const coverage = await rosterCoverage(overview, new Map(), 0);
      const unsupportedRuns = await client.query<RunRow>(
        `SELECT id, status, started_at, completed_at, records_fetched, records_accepted,
                counts, warnings, error, retry_after_seconds
           FROM market_value_sync_runs
          WHERE league_id = $1 AND provider = $2 AND context_key = $3
          ORDER BY started_at DESC, id DESC LIMIT 1`,
        [leagueId, PROVIDER, `unsupported:${leagueId}`],
      );
      const latestAttempt = unsupportedRuns.rows[0]
        ? runResponse(unsupportedRuns.rows[0])
        : null;
      return {
        provider: PROVIDER, context: null, snapshotId: null, snapshotVersion: null,
        retrievedAt: null, lastObservedAt: null, lastSuccessfulRetrieval: null,
        latestAttempt,
        latestFailure: latestAttempt?.status === "FAILED" ? latestAttempt : null,
        status: "UNSUPPORTED", isStale: true,
        staleReason:
          latestAttempt?.error ??
          "Persisted league settings are not supported by FantasyCalc.",
        coverage, warnings: resolution.reasons,
      };
    }
    const context = resolution.context;
    const snapshotResult = await client.query<SnapshotRow>(
      `SELECT id, provider_version, retrieved_at, last_observed_at
         FROM market_value_snapshots
        WHERE provider = $1 AND context_key = $2
        ORDER BY last_observed_at DESC, id DESC LIMIT 1`,
      [PROVIDER, context.contextKey],
    );
    const snapshot = snapshotResult.rows[0] ?? null;
    const playerRows = snapshot
      ? await client.query<{ canonical_player_id: string | null; market_value: string | number | null; raw_metadata: unknown }>(
          `SELECT canonical_player_id, market_value, raw_metadata
             FROM market_value_snapshot_players WHERE snapshot_id = $1`,
          [snapshot.id],
        )
      : null;
    const marketValues = new Map<string, number>();
    const duplicateCanonicalIds = new Set<string>();
    let picks = 0;
    for (const row of playerRows?.rows ?? []) {
      const position = isObject(row.raw_metadata) && isObject(row.raw_metadata.player)
        ? row.raw_metadata.player.position : null;
      if (position === "PICK") {
        picks += 1;
        continue;
      }
      const value = finite(row.market_value);
      if (row.canonical_player_id && value !== null && value >= 0) {
        if (marketValues.has(row.canonical_player_id)) {
          duplicateCanonicalIds.add(row.canonical_player_id);
        } else {
          marketValues.set(row.canonical_player_id, value);
        }
      }
    }
    for (const canonicalPlayerId of duplicateCanonicalIds) {
      marketValues.delete(canonicalPlayerId);
    }
    const attempts = await client.query<RunRow>(
      `SELECT id, status, started_at, completed_at, records_fetched, records_accepted,
              counts, warnings, error, retry_after_seconds
         FROM market_value_sync_runs
        WHERE league_id = $1 AND provider = $2 AND context_key = $3
        ORDER BY started_at DESC, id DESC`,
      [leagueId, PROVIDER, context.contextKey],
    );
    const latestAttempt = attempts.rows[0] ? runResponse(attempts.rows[0]) : null;
    const latestFailure = attempts.rows.find((row) => row.status === "FAILED");
    const globalLatest = await client.query<{ status: MarketValueAttempt["status"] }>(
      `SELECT status FROM market_value_sync_runs
        WHERE provider = $1 AND context_key = $2
        ORDER BY started_at DESC, id DESC LIMIT 1`,
      [PROVIDER, context.contextKey],
    );
    const globalLatestStatus = globalLatest.rows[0]?.status ?? null;
    const lastObservedAt = iso(snapshot?.last_observed_at);
    const failedLatest =
      globalLatestStatus === "FAILED" || globalLatestStatus === "PARTIAL";
    const staleByAge = !lastObservedAt || Date.now() - new Date(lastObservedAt).getTime() > STALE_AFTER_MS;
    const coverage = await rosterCoverage(overview, marketValues, picks);
    const warnings = [
      ...(latestAttempt?.warnings ?? []),
      ...(coverage.unresolvedActivePlayers ? [`${coverage.unresolvedActivePlayers} active roster player(s) have no canonical player ID.`] : []),
      ...(coverage.ambiguousActivePlayers ? [`${coverage.ambiguousActivePlayers} active roster player(s) have ambiguous canonical identity.`] : []),
      ...(coverage.missingActiveCanonicalPlayers ? [`${coverage.missingActiveCanonicalPlayers} active canonical roster player(s) lack a compatible market value.`] : []),
      ...(duplicateCanonicalIds.size ? ["A persisted snapshot has duplicate canonical identities; those values were excluded."] : []),
    ];
    const staleReason = !snapshot
      ? "No compatible FantasyCalc market-value snapshot is available."
      : globalLatestStatus === "PARTIAL"
        ? "The latest compatible market-value snapshot is incomplete."
      : failedLatest
        ? "The latest market-value synchronization did not fully succeed; showing the last successful snapshot."
        : staleByAge
          ? "The compatible market-value snapshot is older than 24 hours."
          : null;
    return {
      provider: PROVIDER, context, snapshotId: snapshot?.id ?? null,
      snapshotVersion: snapshot?.provider_version ?? null,
      retrievedAt: iso(snapshot?.retrieved_at), lastObservedAt,
      lastSuccessfulRetrieval: lastObservedAt, latestAttempt,
      latestFailure: latestFailure ? runResponse(latestFailure) : null,
      status: !snapshot ? "UNAVAILABLE" : staleReason ? "STALE" : "AVAILABLE",
      isStale: staleReason !== null, staleReason, coverage, warnings,
    };
  } finally {
    ownedClient?.release();
  }
}

/** Read-only adapter for Phase 5B; it never invokes FantasyCalc. */
export async function getPersistedMarketValuesForPowerRankings(
  userId: string,
  leagueId: string,
  overview: Awaited<ReturnType<typeof getLeagueOverview>>,
): Promise<{ values: ReadonlyMap<string, number> | undefined; metadata: MarketValueMetadata }> {
  const metadata = await getMarketValueMetadata(userId, leagueId, { overview });
  if (!metadata.context || !metadata.snapshotId) return { values: undefined, metadata };
  const result = await pool.query<{ canonical_player_id: string; market_value: string | number }>(
    `SELECT canonical_player_id, market_value
       FROM market_value_snapshot_players
      WHERE snapshot_id = $1
        AND canonical_player_id IS NOT NULL
        AND market_value IS NOT NULL`,
    [metadata.snapshotId],
  );
  const values = new Map<string, number>();
  const duplicateCanonicalIds = new Set<string>();
  for (const row of result.rows) {
    const value = finite(row.market_value);
    if (value === null || value < 0) continue;
    if (values.has(row.canonical_player_id)) {
      duplicateCanonicalIds.add(row.canonical_player_id);
    } else {
      values.set(row.canonical_player_id, value);
    }
  }
  for (const canonicalPlayerId of duplicateCanonicalIds) values.delete(canonicalPlayerId);
  return { values, metadata };
}