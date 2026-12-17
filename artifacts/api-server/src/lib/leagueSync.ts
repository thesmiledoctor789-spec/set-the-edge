import { saveTeamPhoto } from "./sharedNfl/teamPhotos";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { pool } from "@workspace/db";
import {
  buildSleeperFactsFromCore,
  fetchSleeperCore,
  sleeperJson,
  type SleeperCoreData,
  type SleeperRoster,
} from "./leagueProviderNormalization";
import { LeagueDomainError } from "./leagueErrors";
import { resolveCanonicalPlayer, resolveSleeperPlayersByProviderId } from "./playerIdentity";
import { settingsMaterial } from "./leagueSyncMaterials";
import { projectSleeperStandingPoints } from "./sleeperStandingPoints";
import {
  fetchSleeperPlayerCatalogOptional,
  populateSleeperPlayerIdentities,
  reconcileSleeperRosterIdentities,
  type SleeperPlayer,
} from "./sleeperIdentity";
import type { TradeSnapshotEntry } from "./leagueTrades";
import { logger } from "./logger";
import {
  transactionId,
  type TransactionSnapshotEntry,
} from "./leagueTransactions";

export type LeagueSyncStatus = "RUNNING" | "SUCCESS" | "PARTIAL" | "FAILED";

export interface LeagueSyncRunResponse {
  id: string;
  status: LeagueSyncStatus;
  startedAt: string;
  completedAt: string | null;
  season: string;
  week: number | null;
  counts: Record<string, number>;
  warnings: string[];
  error: string | null;
}

export interface LeagueSyncStateResponse {
  lastSuccessfulSyncAt: string | null;
  lastAttempt: LeagueSyncRunResponse | null;
  isStale: boolean;
  staleReason: string | null;
}

interface SyncLeague {
  id: string;
  provider: string;
  providerLeagueId: string;
  season: string;
}

interface SyncPayload {
  core: SleeperCoreData;
  facts: ReturnType<typeof buildSleeperFactsFromCore>;
  catalog: Map<string, SleeperPlayer>;
  matchupWeeks: Array<{ week: number; rows: unknown[] }>;
  warnings: string[];
  week: number | null;
  tradeEntries: TradeSnapshotEntry[];
  transactionEntries: TransactionSnapshotEntry[];
}

interface MatchupWeekResponse {
  week: number;
  rows: unknown[] | null;
  error: string | null;
}

interface SleeperState {
  season?: string | number | null;
  week?: number | null;
}

interface SyncRunRow extends QueryResultRow {
  id: string;
  status: LeagueSyncStatus;
  started_at: Date | string;
  completed_at: Date | string | null;
  season: string;
  week: number | null;
  counts: unknown;
  warnings: unknown;
  error: string | null;
}

interface OptionalFetch<T> {
  value: T | null;
  error: string | null;
}

const DEFAULT_FRESHNESS_TTL_MS = 15 * 60 * 1000;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asProviderId(value: unknown): string | null {
  if (typeof value === "number" && Number.isInteger(value)) return String(value);
  return asString(value);
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function asNumeric(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (
    typeof value === "string" &&
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())
  ) {
    return value.trim();
  }
  return null;
}

function asInteger(value: unknown): number | null {
  const number = asNumber(value);
  return number !== null && Number.isInteger(number) ? number : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isObject(value)) return value;
  return Object.keys(value)
    .sort()
    .reduce<Record<string, unknown>>((result, key) => {
      result[key] = canonicalize(value[key]);
      return result;
    }, {});
}

function fingerprint(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(value)))
    .digest("hex");
}

function safeJson(value: unknown): Record<string, unknown> {
  return isObject(value) ? value : {};
}

function errorText(error: unknown): string {
  if (error instanceof LeagueDomainError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Sleeper synchronization failed";
}

function freshnessTtlMs(): number {
  const configured = Number(process.env.LEAGUE_SYNC_FRESHNESS_TTL_MS);
  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_FRESHNESS_TTL_MS;
}

function runResponse(row: SyncRunRow): LeagueSyncRunResponse {
  const counts = isObject(row.counts)
    ? Object.entries(row.counts).reduce<Record<string, number>>((result, [key, value]) => {
        if (typeof value === "number" && Number.isFinite(value)) result[key] = value;
        return result;
      }, {})
    : {};
  const warnings = Array.isArray(row.warnings)
    ? row.warnings.filter((warning): warning is string => typeof warning === "string")
    : [];
  return {
    id: row.id,
    status: row.status,
    startedAt: new Date(row.started_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    season: row.season,
    week: row.week === null || row.week === undefined ? null : Number(row.week),
    counts,
    warnings,
    error: row.error,
  };
}

async function loadSyncRun(
  client: Pick<PoolClient, "query">,
  runId: string,
): Promise<LeagueSyncRunResponse> {
  const result = await client.query<SyncRunRow>(
    `SELECT id, status, started_at, completed_at, season, week, counts, warnings, error
       FROM league_sync_runs
      WHERE id = $1`,
    [runId],
  );
  if (result.rowCount === 0) {
    throw new Error("Created synchronization run could not be read");
  }
  return runResponse(result.rows[0]);
}

export async function getLeagueSyncState(
  client: Pick<PoolClient, "query">,
  leagueId: string,
): Promise<LeagueSyncStateResponse> {
  const result = await client.query<SyncRunRow>(
    `SELECT id, status, started_at, completed_at, season, week, counts, warnings, error
       FROM league_sync_runs
      WHERE league_id = $1
      ORDER BY started_at DESC, id DESC`,
    [leagueId],
  );
  const lastAttempt = result.rows[0] ? runResponse(result.rows[0]) : null;
  const successful = result.rows.find((row) => row.status === "SUCCESS");
  const lastSuccessfulSyncAt = successful?.completed_at
    ? new Date(successful.completed_at).toISOString()
    : null;
  let staleReason: string | null = null;
  if (!lastSuccessfulSyncAt) {
    staleReason = "No fully successful synchronization has completed";
  } else if (lastAttempt?.status === "FAILED") {
    staleReason = "The latest synchronization failed; showing the last successful data";
  } else if (lastAttempt?.status === "PARTIAL") {
    staleReason = "The latest synchronization was partial; some provider sections are incomplete";
  } else if (lastAttempt?.status === "RUNNING") {
    staleReason = "A synchronization is currently running";
  } else if (Date.now() - new Date(lastSuccessfulSyncAt).getTime() > freshnessTtlMs()) {
    staleReason = "The last fully successful synchronization is older than the freshness TTL";
  }
  return {
    lastSuccessfulSyncAt,
    lastAttempt,
    isStale: staleReason !== null,
    staleReason,
  };
}

async function loadLeagueForSync(
  client: Pick<PoolClient, "query">,
  userId: string,
  leagueId: string,
): Promise<SyncLeague> {
  const league = await client.query<SyncLeague>(
    `SELECT l.id, l.provider, l.provider_league_id AS "providerLeagueId", l.season
       FROM leagues l
       JOIN user_leagues ul ON ul.league_id = l.id
      WHERE l.id = $1 AND ul.clerk_user_id = $2`,
    [leagueId, userId],
  );
  if (league.rowCount === 0) {
    const exists = await client.query(`SELECT 1 FROM leagues WHERE id = $1`, [leagueId]);
    throw new LeagueDomainError(
      exists.rowCount ? "You do not have access to this league" : "League not found",
      exists.rowCount ? 403 : 404,
      exists.rowCount ? "LEAGUE_ACCESS_DENIED" : "LEAGUE_NOT_FOUND",
    );
  }
  const row = league.rows[0];
  if (row.provider !== "sleeper") {
    throw new LeagueDomainError(
      "Only Sleeper leagues support season synchronization",
      422,
      "UNSUPPORTED_SYNC_PROVIDER",
    );
  }
  return row;
}

async function optionalSleeperJson<T>(path: string): Promise<OptionalFetch<T>> {
  try {
    return { value: await sleeperJson<T>(path), error: null };
  } catch (error) {
    return { value: null, error: errorText(error) };
  }
}

/**
 * Weekly Sleeper reads are small and independent. All 19 transaction weeks go
 * out in a single round, still far below Sleeper's rate limit.
 */
const SLEEPER_WEEK_BATCH = 19;

async function fetchPlayersCatalog(
  warnings: string[],
): Promise<Map<string, SleeperPlayer>> {
  return fetchSleeperPlayerCatalogOptional(warnings);
}

async function fetchTransactionHistory(providerLeagueId: string): Promise<{
  entries: TransactionSnapshotEntry[];
  tradeEntries: TradeSnapshotEntry[];
}> {
  const entries: TransactionSnapshotEntry[] = [];
  const seen = new Map<string, TransactionSnapshotEntry>();
  const weeks = Array.from({ length: 19 }, (_, week) => week);
  // Sleeper documents transaction coverage by week (including week 0). Keep
  // this bounded just like matchup coverage and never synthesize a result
  // from roster differences.
  for (let offset = 0; offset < weeks.length; offset += SLEEPER_WEEK_BATCH) {
    const batch = weeks.slice(offset, offset + SLEEPER_WEEK_BATCH);
    const responses = await Promise.all(
      batch.map(async (week) => ({
        week,
        response: await optionalSleeperJson<unknown[]>(
          `/league/${encodeURIComponent(providerLeagueId)}/transactions/${week}`,
        ),
      })),
    );
    for (const { week, response } of responses) {
      if (response.error || !Array.isArray(response.value)) {
        throw new LeagueDomainError(
          `Sleeper transaction data for week ${week} was unavailable`,
          422,
          "SLEEPER_UNAVAILABLE",
        );
      }
      for (const value of response.value) {
        if (!isObject(value)) continue;
        const id = transactionId({}, value);
        if (!id) {
          throw new LeagueDomainError(
            `Sleeper returned a transaction without a transaction ID for week ${week}`,
            422,
            "INVALID_PROVIDER_DATA",
          );
        }
        const existing = seen.get(id);
        if (existing) {
          if (fingerprint(existing.transaction) !== fingerprint(value)) {
            throw new LeagueDomainError(
              `Sleeper returned conflicting duplicate transaction ${id}`,
              422,
              "INVALID_PROVIDER_DATA",
            );
          }
          continue;
        }
        const entry = {
          week,
          transactionId: id,
          transaction: value,
        };
        seen.set(id, entry);
        entries.push(entry);
      }
    }
  }
  return {
    entries,
    tradeEntries: entries.filter(
      (entry) => asString(entry.transaction.type)?.toLowerCase() === "trade",
    ),
  };
}

async function historicalWeeks(
  season: string,
  league: SleeperCoreData["league"],
  warnings: string[],
): Promise<{
  weeks: number[];
  currentSeason: boolean;
  startWeek: number;
  horizon: number;
}> {
  const state = await optionalSleeperJson<SleeperState>("/state/nfl");
  const stateSeason = state.value?.season === undefined || state.value?.season === null
    ? null
    : String(state.value.season);
  const stateWeek = asInteger(state.value?.week);
  const settings = safeJson(league.settings);
  const configuredStart = asInteger(
    settings.start_week ?? settings.season_start_week ?? settings.league_start_week,
  );
  const configuredPlayoffStart = asInteger(
    settings.playoff_week_start ?? settings.playoffs_start_week,
  );
  const startWeek =
    configuredStart !== null && configuredStart >= 1 && configuredStart <= 18
      ? configuredStart
      : 1;
  const regularSeasonHorizon =
    configuredPlayoffStart !== null &&
    configuredPlayoffStart > startWeek &&
    configuredPlayoffStart <= 19
      ? configuredPlayoffStart - 1
      : 18;
  if (stateSeason === season && stateWeek !== null && stateWeek >= startWeek) {
    const horizon = Math.max(startWeek, Math.min(stateWeek, regularSeasonHorizon));
    return {
      weeks: Array.from({ length: horizon - startWeek + 1 }, (_, index) => startWeek + index),
      currentSeason: true,
      startWeek,
      horizon,
    };
  }
  if (stateSeason !== null && stateSeason !== season) {
    // Never use the current season's week for a historical league.
    return {
      weeks: Array.from(
        { length: regularSeasonHorizon - startWeek + 1 },
        (_, index) => startWeek + index,
      ),
      currentSeason: false,
      startWeek,
      horizon: regularSeasonHorizon,
    };
  }
  warnings.push(
    state.error
      ? "Sleeper season state was unavailable; season matchup coverage may be incomplete"
      : "Sleeper season state did not identify a matching week; season matchup coverage may be incomplete",
  );
  return {
    weeks: Array.from(
      { length: regularSeasonHorizon - startWeek + 1 },
      (_, index) => startWeek + index,
    ),
    currentSeason: false,
    startWeek,
    horizon: regularSeasonHorizon,
  };
}

async function fetchSyncPayload(league: SyncLeague): Promise<SyncPayload> {
  const core = await fetchSleeperCore(league.providerLeagueId);
  const providerSport = asString(core.league.sport)?.toLowerCase();
  if (providerSport && providerSport !== "nfl") {
    throw new LeagueDomainError(
      `Sleeper synchronization does not support ${providerSport.toUpperCase()} leagues`,
      422,
      "UNSUPPORTED_SYNC_SPORT",
    );
  }
  const facts = buildSleeperFactsFromCore(
    {
      provider: "sleeper",
      providerLeagueId: league.providerLeagueId,
      season: league.season,
      idempotencyKey: `sync-${league.id}`,
    },
    core,
  );
  const warnings: string[] = [];
  // The player catalog, transaction history, and matchups do not depend on
  // one another, so load them all at the same time. Matchups only need the
  // season state, so they start as soon as that small call returns instead of
  // waiting behind the 19 weeks of transactions.
  const fetchMatchupWeeks = async (weeks: number[]) => {
    // Every week is requested at once: a full season is at most 18 small
    // reads, well under Sleeper's rate limit.
    return Promise.all(
      weeks.map(async (week) => ({
        week,
        response: await optionalSleeperJson<unknown[]>(
          `/league/${encodeURIComponent(league.providerLeagueId)}/matchups/${week}`,
        ),
      })),
    );
  };
  const [
    catalog,
    { entries: transactionEntries, tradeEntries },
    { currentSeason, matchupResponses },
  ] = await Promise.all([
    fetchPlayersCatalog(warnings),
    fetchTransactionHistory(league.providerLeagueId),
    historicalWeeks(league.season, core.league, warnings).then(async (season) => ({
      currentSeason: season.currentSeason,
      matchupResponses: await fetchMatchupWeeks(season.weeks),
    })),
  ]);
  const matchupWeeks: Array<{ week: number; rows: unknown[] }> = [];
  const responses: MatchupWeekResponse[] = [];
  for (const { week, response } of matchupResponses) {
    if (response.error || !Array.isArray(response.value)) {
      responses.push({ week, rows: null, error: response.error ?? "invalid response" });
      continue;
    }
    if (response.value.length === 0) {
      responses.push({ week, rows: [], error: null });
      continue;
    }
    if (
      !response.value.some(
        (row) =>
          isObject(row) &&
          asProviderId(row.matchup_id) !== null &&
          asProviderId(row.roster_id) !== null,
      )
    ) {
      responses.push({
        week,
        rows: null,
        error: "no usable matchup participants",
      });
      continue;
    }
    responses.push({ week, rows: response.value, error: null });
    matchupWeeks.push({ week, rows: response.value });
  }
  const populatedWeeks = responses
    .filter((response) => response.rows !== null && response.rows.length > 0)
    .map((response) => response.week);
  const observedCoverageWeek =
    populatedWeeks.length > 0 ? Math.max(...populatedWeeks) : null;
  for (const response of responses) {
    const isIncomplete = response.error !== null || response.rows?.length === 0;
    if (!isIncomplete) continue;
    // For an historical season, weeks after the last populated response are
    // expected trailing empties (e.g. after that league's playoffs). Interior
    // gaps remain warnings and never erase accepted prior participants.
    const isTrailingHistoricalEmpty =
      !currentSeason &&
      observedCoverageWeek !== null &&
      response.week > observedCoverageWeek &&
      response.error === null &&
      response.rows?.length === 0;
    if (!isTrailingHistoricalEmpty) {
      warnings.push(
        response.error
          ? `Sleeper matchup data for week ${response.week} was incomplete; prior participants were preserved`
          : `Sleeper returned no matchup participants for week ${response.week}; prior participants were preserved`,
      );
    }
  }
  return {
    core,
    facts,
    catalog,
    matchupWeeks,
    warnings,
    week: observedCoverageWeek,
    tradeEntries,
    transactionEntries,
  };
}

function teamIdFor(leagueId: string, teamKey: string): string {
  return `${leagueId}_tm_${fingerprint(teamKey).slice(0, 20)}`;
}

function settingsIdFor(leagueId: string, revision: number): string {
  return `${leagueId}_settings_${revision}`;
}

function runIdFor(): string {
  return `sync_${randomUUID().replace(/-/g, "")}`;
}

function snapshotIdFor(
  leagueId: string,
  teamId: string,
  scoringPeriod: number | null,
  contentFingerprint: string,
): string {
  return `rs_${fingerprint(`${leagueId}\u0000${teamId}\u0000${scoringPeriod ?? ""}\u0000${contentFingerprint}`).slice(0, 32)}`;
}

function participantIdFor(
  leagueId: string,
  season: string,
  week: number,
  matchupId: string,
  providerTeamId: string | null,
): string {
  return `mu_${fingerprint(`${leagueId}\u0000${season}\u0000${week}\u0000${matchupId}\u0000${providerTeamId ?? ""}`).slice(0, 32)}`;
}

function standingIdFor(
  leagueId: string,
  season: string,
  week: number | null,
  providerTeamId: string,
): string {
  return `st_${fingerprint(`${leagueId}\u0000${season}\u0000${week ?? ""}\u0000${providerTeamId}`).slice(0, 32)}`;
}

function memberIdFor(leagueId: string, provider: string, providerUserId: string): string {
  return `lm_${fingerprint(`${leagueId}\u0000${provider}\u0000${providerUserId}`).slice(0, 32)}`;
}

function rosterContent(
  roster: SleeperRoster,
  providerPlayers: string[],
  starters: Array<string | null>,
  statuses: Record<string, string>,
): string {
  return fingerprint({
    providerPlayers: [...providerPlayers].sort(),
    starters,
    statuses: Object.keys(statuses)
      .sort()
      .map((id) => [id, statuses[id]]),
  });
}

function rosterId(roster: SleeperRoster): string | null {
  return asProviderId(roster.roster_id);
}

function idsFromRoster(value: unknown): string[] {
  return asArray(value)
    .map(asProviderId)
    .filter((id): id is string => id !== null && id !== "0");
}

function starterSlots(roster: SleeperRoster): Array<string | null> {
  return asArray(roster.starters).map((value) => {
    const id = asProviderId(value);
    return id === null || id === "0" ? null : id;
  });
}

function resolutionMetadata(
  result: Awaited<ReturnType<typeof resolveCanonicalPlayer>>,
): Record<string, unknown> {
  if (result.status === "AMBIGUOUS") return { candidates: result.candidates };
  return result.status === "RESOLVED" ? { matchedBy: result.matchedBy } : {};
}

function narrowPlayerMetadata(player: SleeperPlayer | undefined): Record<string, unknown> | null {
  if (!player) return null;
  return {
    fullName: player.full_name ?? null,
    firstName: player.first_name ?? null,
    lastName: player.last_name ?? null,
    position: player.position ?? null,
    nflTeam: player.team ?? null,
  };
}

type PlayerResolution = Awaited<ReturnType<typeof resolveCanonicalPlayer>>;

function matchupPlayerIds(raw: Record<string, unknown>): string[] {
  const ids = new Set<string>();
  for (const key of ["players", "starters"]) {
    for (const id of idsFromRoster(raw[key])) ids.add(id);
  }
  const points = raw.players_points;
  if (isObject(points)) {
    for (const id of Object.keys(points)) {
      const providerId = asProviderId(id);
      if (providerId && providerId !== "0") ids.add(providerId);
    }
  }
  return [...ids];
}

function playerStatus(
  playerId: string,
  roster: SleeperRoster,
  starterIds: Set<string>,
  reserveIds: Set<string>,
  taxiIds: Set<string>,
): string {
  if (starterIds.has(playerId)) return "STARTER";
  if (reserveIds.has(playerId)) return "IR";
  if (taxiIds.has(playerId)) return "TAXI";
  return "BENCH";
}

function starterSlotNames(
  roster: SleeperRoster,
  facts: SyncPayload["facts"],
): Array<string | null> {
  const configured = asArray(facts.settings.values.rosterPositions).map(asString);
  return starterSlots(roster).map((_providerPlayerId, index) => configured[index] ?? null);
}

function completionState(value: unknown): string {
  const source = isObject(value) ? asString(value.status)?.toLowerCase() : null;
  if (source === "complete" || source === "completed") return "COMPLETE";
  if (source === "in_progress" || source === "live") return "IN_PROGRESS";
  if (source === "scheduled" || source === "upcoming") return "SCHEDULED";
  // Sleeper matchup responses often have no explicit lifecycle marker. Do
  // not infer LIVE/FINAL merely from points or the current week.
  return "UNKNOWN";
}

async function upsertSettings(
  client: PoolClient,
  leagueId: string,
  facts: SyncPayload["facts"],
): Promise<number> {
  const settings = facts.settings;
  const materialFingerprint = fingerprint(settingsMaterial(settings));
  const latest = await client.query<{
    revision: number;
    material_fingerprint: string | null;
  }>(
    `SELECT revision, material_fingerprint
       FROM league_settings_versions
      WHERE league_id = $1
      ORDER BY revision DESC
      LIMIT 1`,
    [leagueId],
  );
  if ((latest.rowCount ?? 0) > 0) {
    const row = latest.rows[0];
    if (row.material_fingerprint === materialFingerprint) return Number(row.revision);
    // Phase 3 rows predate material_fingerprint. Compare all material
    // columns conservatively before appending a revision.
    if (!row.material_fingerprint) {
      const existing = await client.query(
        `SELECT scoring_format, ppr_value, team_count, qb_slots, rb_slots,
                wr_slots, te_slots, flex_slots, superflex, k_slots, def_slots,
                bench_spots, values
           FROM league_settings_versions
          WHERE league_id = $1 AND revision = $2`,
        [leagueId, row.revision],
      );
      const previous = existing.rows[0];
      if (
        previous &&
        fingerprint(settingsMaterial({
          scoringFormat: previous.scoring_format,
          pprValue: previous.ppr_value === null ? null : Number(previous.ppr_value),
          teamCount: Number(previous.team_count),
          qbSlots: Number(previous.qb_slots),
          rbSlots: Number(previous.rb_slots),
          wrSlots: Number(previous.wr_slots),
          teSlots: Number(previous.te_slots),
          flexSlots: Number(previous.flex_slots),
          superflex: Boolean(previous.superflex),
          kSlots: Number(previous.k_slots),
          defSlots: Number(previous.def_slots),
          benchSpots: Number(previous.bench_spots),
          values: safeJson(previous.values),
        })) === materialFingerprint
      ) {
        await client.query(
          `UPDATE league_settings_versions
              SET material_fingerprint = $1
            WHERE league_id = $2 AND revision = $3`,
          [materialFingerprint, leagueId, row.revision],
        );
        return Number(row.revision);
      }
    }
  }
  const revision = (latest.rowCount ?? 0) > 0 ? Number(latest.rows[0].revision) + 1 : 1;
  await client.query(
    `INSERT INTO league_settings_versions
      (id, league_id, revision, scoring_format, ppr_value, team_count,
       qb_slots, rb_slots, wr_slots, te_slots, flex_slots, superflex,
       k_slots, def_slots, bench_spots, values, material_fingerprint, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             $14, $15, $16, $17, 'sleeper')`,
    [
      settingsIdFor(leagueId, revision),
      leagueId,
      revision,
      settings.scoringFormat,
      settings.pprValue,
      settings.teamCount,
      settings.qbSlots,
      settings.rbSlots,
      settings.wrSlots,
      settings.teSlots,
      settings.flexSlots,
      settings.superflex,
      settings.kSlots,
      settings.defSlots,
      settings.benchSpots,
      settings.values,
      materialFingerprint,
    ],
  );
  return revision;
}

async function persistPayload(
  client: PoolClient,
  league: SyncLeague,
  runId: string,
  payload: SyncPayload,
): Promise<{ counts: Record<string, number>; warnings: string[]; settingsRevision: number; snapshotId: string | null }> {
  const { facts, core, catalog } = payload;
  const warnings = [...payload.warnings];
  const counts: Record<string, number> = {
    settings: 0,
    teams: 0,
    members: 0,
    rosters: 0,
    rosterPlayers: 0,
    resolved: 0,
    unresolved: 0,
    ambiguous: 0,
    matchupParticipants: 0,
    standings: 0,
    tradeTransactions: 0,
  };
  const rosterProviderIds = new Set<string>();
  const allProviderIds = new Set<string>();
  for (const roster of core.rosters) {
    for (const providerId of [
      ...idsFromRoster(roster.players),
      ...idsFromRoster(roster.reserve),
      ...idsFromRoster(roster.taxi),
      ...starterSlots(roster).filter((id): id is string => id !== null),
    ]) {
      rosterProviderIds.add(providerId);
      allProviderIds.add(providerId);
    }
  }
  for (const matchupWeek of payload.matchupWeeks) {
    for (const raw of matchupWeek.rows) {
      if (!isObject(raw)) continue;
      for (const providerId of matchupPlayerIds(raw)) allProviderIds.add(providerId);
    }
  }
  // Accept roster identities in the same transaction as the new snapshot.
  // A market refresh may have completed before these IDs first appeared;
  // identity recovery must not depend on Stats Guy's provider cooldown.
  await client.query("SELECT pg_advisory_xact_lock(hashtext('sleeper-player-identity-population'))");
  const identity = await populateSleeperPlayerIdentities(catalog, {
    providerPlayerIds: [...allProviderIds],
    leagueId: league.id,
    client,
  });
  counts.identityMappingsCreated = identity.populatedProviderMappings;
  counts.identityCanonicalsCreated = identity.populatedCanonicalPlayers;
  counts.identityCanonicalsReused = identity.reusedVerifiedCanonicals;
  if (identity.conflicts || identity.skippedIdMismatch || identity.skippedMissingMetadata) {
    warnings.push(
      `Sleeper identity reconciliation blocked ${identity.conflicts} conflict(s), ${identity.skippedIdMismatch} mismatched ID(s), and ${identity.skippedMissingMetadata} row(s) without usable metadata.`,
      ...identity.reasons,
    );
  }
  // One bulk lookup instead of two queries per player: a season of matchups
  // touches hundreds of players, and per-player round trips were the bulk of
  // the sync time.
  const playerResolutions: Map<string, PlayerResolution> =
    await resolveSleeperPlayersByProviderId([...allProviderIds], { client });
  const unresolvedRosterIds = [...rosterProviderIds].filter(
    (id) => playerResolutions.get(id)?.status !== "RESOLVED",
  );
  if (unresolvedRosterIds.length) {
    warnings.push(
      `Sleeper roster identity unavailable for ${unresolvedRosterIds.length} player(s): ${
        unresolvedRosterIds.map((id) => `${id} (${
          !catalog.has(id) ? "missing from Sleeper catalog" :
          playerResolutions.get(id)?.status === "AMBIGUOUS" ? "ambiguous active provider mappings" :
          "no verified active Sleeper mapping"
        })`).join(", ")
      }.`,
    );
  }

  await client.query(
    `UPDATE leagues
        SET name = $1, season = $2, status = 'SYNCED', updated_at = NOW()
      WHERE id = $3`,
    [facts.name, facts.season, league.id],
  );
  const settingsRevision = await upsertSettings(client, league.id, facts);
  counts.settings = 1;

  const teamIds = new Map<string, string>();
  for (const team of facts.teams) {
    const teamId = teamIdFor(league.id, team.teamKey);
    await client.query(
      `INSERT INTO league_teams
        (id, league_id, provider_team_id, team_key, name, manager_name, source)
       VALUES ($1, $2, $3, $4, $5, $6, 'sleeper')
       ON CONFLICT (league_id, team_key)
       DO UPDATE SET provider_team_id = EXCLUDED.provider_team_id,
                     name = EXCLUDED.name,
                     manager_name = EXCLUDED.manager_name,
                     source = EXCLUDED.source,
                     updated_at = NOW()`,
      [teamId, league.id, team.providerTeamId, team.teamKey, team.name, team.managerName],
    );
    // Photos live in their own table and are saved on a separate connection, so they can never fail a sync.
    if (team.avatarUrl) void saveTeamPhoto(teamId, league.id, team.avatarUrl);
    const row = await client.query<{ id: string }>(
      `SELECT id FROM league_teams
        WHERE league_id = $1 AND provider_team_id = $2`,
      [league.id, team.providerTeamId],
    );
    if (row.rows[0]) teamIds.set(team.providerTeamId ?? "", row.rows[0].id);
    counts.teams += 1;
  }

  const userById = new Map(
    core.users
      .map((user) => [asProviderId(user.user_id), user] as const)
      .filter((entry): entry is readonly [string, (typeof core.users)[number]] => entry[0] !== null),
  );
  const rosterByOwner = new Map<string, string>();
  for (const roster of core.rosters) {
    const providerTeamId = rosterId(roster);
    const ownerId = asProviderId(roster.owner_id);
    if (providerTeamId && ownerId) rosterByOwner.set(ownerId, providerTeamId);
  }
  for (const user of core.users) {
    const providerUserId = asProviderId(user.user_id);
    if (!providerUserId) continue;
    const providerTeamId = rosterByOwner.get(providerUserId) ?? null;
    await client.query(
      `INSERT INTO league_members
        (id, league_id, provider, provider_user_id, team_id, display_name, metadata)
       VALUES ($1, $2, 'sleeper', $3, $4, $5, $6)
       ON CONFLICT (league_id, provider, provider_user_id)
       DO UPDATE SET team_id = EXCLUDED.team_id,
                     display_name = EXCLUDED.display_name,
                     metadata = EXCLUDED.metadata,
                     updated_at = NOW()`,
      [
        memberIdFor(league.id, "sleeper", providerUserId),
        league.id,
        providerUserId,
        providerTeamId ? teamIds.get(providerTeamId) ?? null : null,
        asString(user.display_name),
        safeJson(user.metadata),
      ],
    );
    counts.members += 1;
  }

  let firstSnapshotId: string | null = null;
  for (const roster of core.rosters) {
    const providerTeamId = rosterId(roster);
    if (!providerTeamId) continue;
    const teamId = teamIds.get(providerTeamId);
    if (!teamId) {
      warnings.push(`Roster ${providerTeamId} had no persisted team; roster section was skipped`);
      continue;
    }
    const starters = starterSlots(roster);
    const slotNames = starterSlotNames(roster, facts);
    const starterIds = new Set(starters.filter((id): id is string => id !== null));
    const starterNameByPlayer = new Map<string, string | null>();
    starters.forEach((providerPlayerId, index) => {
      if (providerPlayerId !== null) {
        starterNameByPlayer.set(providerPlayerId, slotNames[index] ?? null);
      }
    });
    const reserveIds = new Set(idsFromRoster(roster.reserve));
    const taxiIds = new Set(idsFromRoster(roster.taxi));
    const providerPlayers = [
      ...new Set([
        ...idsFromRoster(roster.players),
        ...idsFromRoster(roster.reserve),
        ...idsFromRoster(roster.taxi),
        ...starters.filter((id): id is string => id !== null),
      ]),
    ];
    const statuses = Object.fromEntries(
      providerPlayers.map((id) => [id, playerStatus(id, roster, starterIds, reserveIds, taxiIds)]),
    );
    // A missing observed matchup week is genuinely unknown. Never encode it
    // as week 0, which is not a Sleeper scoring period.
    const scoringPeriod = payload.week;
    const contentFingerprint = rosterContent(roster, providerPlayers, starters, statuses);
    const snapshotId = snapshotIdFor(league.id, teamId, scoringPeriod, contentFingerprint);
    await client.query(
      `INSERT INTO roster_snapshots
        (id, league_id, team_id, settings_revision, scoring_period, source,
         content_fingerprint, captured_at)
       VALUES ($1, $2, $3, $4, $5, 'sleeper', $6, NOW())
       ON CONFLICT (id) DO UPDATE SET updated_at = NOW()`,
      [snapshotId, league.id, teamId, settingsRevision, scoringPeriod, contentFingerprint],
    );
    const actualSnapshot = await client.query<{ id: string }>(
      `SELECT id FROM roster_snapshots WHERE id = $1`,
      [snapshotId],
    );
    const persistedSnapshotId = actualSnapshot.rows[0]?.id ?? snapshotId;
    firstSnapshotId ??= persistedSnapshotId;
    await client.query(
      `INSERT INTO roster_snapshot_slots
        (id, snapshot_id, league_id, team_id, slot_index, provider_player_id,
         slot_name, slot_status, raw_metadata)
       SELECT x.id, $1, $2, $3, x.slot_index, x.provider_player_id,
              x.slot_name,
              CASE WHEN x.provider_player_id IS NULL THEN 'EMPTY' ELSE 'STARTER' END,
              x.raw_metadata
         FROM jsonb_to_recordset($4::jsonb) AS x(
           id text, slot_index integer, provider_player_id text,
           slot_name text, raw_metadata jsonb
         )
       ON CONFLICT (snapshot_id, slot_index)
       DO NOTHING`,
      [
        persistedSnapshotId,
        league.id,
        teamId,
        JSON.stringify(starters.map((providerPlayerId, slotIndex) => ({
          id: `slot_${fingerprint(`${persistedSnapshotId}\u0000${slotIndex}`).slice(0, 24)}`,
          slot_index: slotIndex,
          provider_player_id: providerPlayerId,
          slot_name: slotNames[slotIndex] ?? null,
          raw_metadata: providerPlayerId === null ? { sentinel: "0" } : {},
        }))),
      ],
    );

    // A snapshot is immutable. Replaying an unchanged fingerprint should
    // never rewrite its player history.
    const existingPlayers = await client.query(
      `SELECT 1 FROM roster_snapshot_players WHERE snapshot_id = $1 LIMIT 1`,
      [persistedSnapshotId],
    );
    // Snapshot deduplication must not skip fresh standings for this team.
    const playersToInsert = (existingPlayers.rowCount ?? 0) > 0 ? [] : providerPlayers;
    const playerRows: Array<Record<string, unknown>> = [];
    for (const providerPlayerId of playersToInsert) {
      const player = catalog.get(providerPlayerId);
      const resolution = playerResolutions.get(providerPlayerId);
      if (!resolution) continue;
      const status = playerStatus(providerPlayerId, roster, starterIds, reserveIds, taxiIds);
      playerRows.push({
        id: `rsp_${fingerprint(`${persistedSnapshotId}\u0000${providerPlayerId}`).slice(0, 32)}`,
        canonical_player_id: resolution.canonicalPlayerId,
        roster_status: status,
        lineup_status: starterIds.has(providerPlayerId)
          ? starterNameByPlayer.get(providerPlayerId) ?? "STARTER"
          : status,
        provider_player_id: providerPlayerId,
        resolution_status: resolution.status,
        resolution_metadata: resolutionMetadata(resolution),
        raw_metadata: {
          providerPlayer: player ?? null,
          providerRosterId: providerTeamId,
        },
      });
      counts.rosterPlayers += 1;
      counts[resolution.status.toLowerCase()] += 1;
    }
    if (playerRows.length) {
      // One insert per roster instead of one per player.
      await client.query(
        `INSERT INTO roster_snapshot_players
          (id, snapshot_id, league_id, team_id, canonical_player_id,
           roster_status, lineup_status, provider_player_id,
           resolution_status, resolution_metadata, raw_metadata)
         SELECT x.id, $1, $2, $3, x.canonical_player_id,
                x.roster_status, x.lineup_status, x.provider_player_id,
                x.resolution_status, x.resolution_metadata, x.raw_metadata
           FROM jsonb_to_recordset($4::jsonb) AS x(
             id text, canonical_player_id text, roster_status text,
             lineup_status text, provider_player_id text,
             resolution_status text, resolution_metadata jsonb,
             raw_metadata jsonb
           )
         ON CONFLICT (snapshot_id, provider_player_id)
         DO NOTHING`,
        [persistedSnapshotId, league.id, teamId, JSON.stringify(playerRows)],
      );
    }
    counts.rosters += 1;

    const rosterSettings = safeJson(roster.settings);
    const wins = asInteger(rosterSettings.wins);
    const losses = asInteger(rosterSettings.losses);
    const ties = asInteger(rosterSettings.ties);
    const { pointsFor, pointsAgainst } = projectSleeperStandingPoints(rosterSettings);
    if (wins !== null || losses !== null || ties !== null || pointsFor !== null || pointsAgainst !== null) {
      const standingWeek = payload.week;
      const standingRaw = {
        settings: rosterSettings,
        fpts: rosterSettings.fpts ?? null,
        fptsDecimal: rosterSettings.fpts_decimal ?? null,
        fptsAgainst: rosterSettings.fpts_against ?? null,
        fptsAgainstDecimal: rosterSettings.fpts_against_decimal ?? null,
      };
      await client.query(
        `INSERT INTO league_standings
          (id, league_id, season, week, team_id, provider_team_id, wins,
           losses, ties, points_for, points_against, content_fingerprint,
           raw_metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id)
         DO UPDATE SET team_id = EXCLUDED.team_id,
                       wins = EXCLUDED.wins,
                       losses = EXCLUDED.losses,
                       ties = EXCLUDED.ties,
                       points_for = EXCLUDED.points_for,
                       points_against = EXCLUDED.points_against,
                       content_fingerprint = EXCLUDED.content_fingerprint,
                       raw_metadata = EXCLUDED.raw_metadata,
                       updated_at = NOW()`,
        [
          standingIdFor(league.id, league.season, standingWeek, providerTeamId),
          league.id,
          league.season,
          standingWeek,
          teamId,
          providerTeamId,
          wins,
          losses,
          ties,
          pointsFor,
          pointsAgainst,
          fingerprint(standingRaw),
          standingRaw,
        ],
      );
      counts.standings += 1;
    }
  }

  // A previously accepted snapshot is immutable as a roster observation, but
  // its nullable canonical identity may be safely reconciled after an
  // authoritative Sleeper mapping is populated. This exact-ID-only update
  // does not create a snapshot, alter its fingerprint, or rewrite raw
  // provider metadata. Run it once after all rosters are accepted rather than
  // rescanning the entire league once per roster.
  await reconcileSleeperRosterIdentities(client, league.id);

  const matchupRows = new Map<string, Record<string, unknown>>();
  for (const matchupWeek of payload.matchupWeeks) {
    for (const raw of matchupWeek.rows) {
      if (!isObject(raw)) continue;
      const matchupId = asProviderId(raw.matchup_id);
      const providerTeamId = asProviderId(raw.roster_id);
      if (!matchupId || !providerTeamId) {
        warnings.push(`Incomplete matchup participant for week ${matchupWeek.week} was preserved as a warning`);
        continue;
      }
      const customPoints = asNumeric(raw.custom_points);
      const providerPoints = asNumeric(raw.points);
      const effectivePoints = customPoints ?? providerPoints;
      const teamId = teamIds.get(providerTeamId) ?? null;
      const matchupOnlyResolutions = Object.fromEntries(
        matchupPlayerIds(raw)
          .filter((providerPlayerId) => !rosterProviderIds.has(providerPlayerId))
          .map((providerPlayerId) => {
            const resolution = playerResolutions.get(providerPlayerId);
            return [
              providerPlayerId,
              {
                status: resolution?.status ?? "UNRESOLVED",
                canonicalPlayerId: resolution?.canonicalPlayerId ?? null,
                resolutionMetadata: resolution ? resolutionMetadata(resolution) : {},
                providerPlayer: narrowPlayerMetadata(catalog.get(providerPlayerId)),
              },
            ];
          }),
      );
      const rawMetadata = {
        matchupId,
        rosterId: providerTeamId,
        customPoints,
        providerPoints,
        matchupOnlyPlayerResolutions: matchupOnlyResolutions,
        source: raw,
      };
      const contentFingerprint = fingerprint({
        matchupId,
        providerTeamId,
        points: effectivePoints,
        customPoints,
        source: raw,
      });
      // Last write wins for a repeated participant, exactly as the old
      // one-row-at-a-time upserts behaved.
      matchupRows.set(`${matchupWeek.week}\u0000${matchupId}\u0000${providerTeamId}`, {
        id: participantIdFor(league.id, league.season, matchupWeek.week, matchupId, providerTeamId),
        week: matchupWeek.week,
        matchup_id: matchupId,
        team_id: teamId,
        provider_team_id: providerTeamId,
        points: effectivePoints,
        custom_points: customPoints,
        completion_state: completionState(raw),
        content_fingerprint: contentFingerprint,
        raw_metadata: rawMetadata,
      });
      counts.matchupParticipants += 1;
    }
  }
  if (matchupRows.size) {
    // One upsert for the whole season instead of one per team per week.
    await client.query(
      `INSERT INTO league_matchups
        (id, league_id, season, week, matchup_id, team_id,
         provider_team_id, points, custom_points, completion_state,
         content_fingerprint, raw_metadata)
       SELECT x.id, $1, $2, x.week, x.matchup_id, x.team_id,
              x.provider_team_id, x.points, x.custom_points, x.completion_state,
              x.content_fingerprint, x.raw_metadata
         FROM jsonb_to_recordset($3::jsonb) AS x(
           id text, week integer, matchup_id text, team_id text,
           provider_team_id text, points numeric, custom_points numeric,
           completion_state text, content_fingerprint text, raw_metadata jsonb
         )
       ON CONFLICT (league_id, season, week, matchup_id, provider_team_id)
       DO UPDATE SET team_id = EXCLUDED.team_id,
                     points = EXCLUDED.points,
                     custom_points = EXCLUDED.custom_points,
                     completion_state = EXCLUDED.completion_state,
                     content_fingerprint = EXCLUDED.content_fingerprint,
                     raw_metadata = EXCLUDED.raw_metadata,
                     updated_at = NOW()`,
      [league.id, league.season, JSON.stringify([...matchupRows.values()])],
    );
  }
  await client.query(
    `INSERT INTO league_trade_snapshots (id, league_id, trades, captured_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (league_id)
     DO UPDATE SET trades = EXCLUDED.trades, captured_at = EXCLUDED.captured_at`,
    [
      `${league.id}_trades`,
      league.id,
      JSON.stringify({ version: 2, transactions: payload.transactionEntries }),
    ],
  );
  counts.tradeTransactions = payload.tradeEntries.length;
  return { counts, warnings, settingsRevision, snapshotId: firstSnapshotId };
}

async function markRun(
  client: Pick<PoolClient, "query">,
  runId: string,
  status: LeagueSyncStatus,
  counts: Record<string, number>,
  warnings: string[],
  error: string | null,
  snapshotId: string | null,
  settingsRevision: number | null,
): Promise<void> {
  const result = await client.query(
    `UPDATE league_sync_runs
        SET status = $1, completed_at = NOW(), counts = $2, warnings = $3,
            error = $4, snapshot_id = $5, settings_revision = $6, updated_at = NOW()
      WHERE id = $7 AND status = 'RUNNING'`,
    [
      status,
      JSON.stringify(counts),
      JSON.stringify(warnings),
      error,
      snapshotId,
      settingsRevision,
      runId,
    ],
  );
  if ((result.rowCount ?? 0) !== 1) {
    throw new Error("Synchronization run is no longer RUNNING");
  }
}

/**
 * Failure recording is intentionally conditional. A connection error around
 * COMMIT leaves its outcome unknown; never rewrite a run that committed
 * SUCCESS/PARTIAL into FAILED.
 */
async function markRunFailedIfRunning(
  client: Pick<PoolClient, "query">,
  runId: string,
  error: string,
): Promise<void> {
  await client.query(
    `UPDATE league_sync_runs
        SET status = 'FAILED', completed_at = NOW(), counts = '{}'::jsonb,
            warnings = '[]'::jsonb, error = $1, updated_at = NOW()
      WHERE id = $2 AND status = 'RUNNING'`,
    [error, runId],
  );
}

async function acquireLeagueLock(
  client: PoolClient,
  leagueId: string,
): Promise<boolean> {
  const result = await client.query<{ locked: boolean }>(
    `SELECT pg_try_advisory_lock(hashtext($1)) AS locked`,
    [leagueId],
  );
  return result.rows[0]?.locked === true;
}

async function releaseLeagueLock(client: PoolClient, leagueId: string): Promise<void> {
  await client.query(`SELECT pg_advisory_unlock(hashtext($1))`, [leagueId]).catch(() => undefined);
}

/** Only call while holding this league's advisory lock: an orphan is then certain. */
export async function failStaleRuns(client: PoolClient, leagueId: string): Promise<void> {
  await client.query(
    `UPDATE league_sync_runs
        SET status = 'FAILED',
            completed_at = COALESCE(completed_at, NOW()),
            error = COALESCE(error, 'Synchronization lease expired'),
            warnings = CASE
              WHEN jsonb_typeof(warnings) = 'array' THEN warnings || '["Recovered stale RUNNING synchronization"]'::jsonb
              ELSE '["Recovered stale RUNNING synchronization"]'::jsonb
            END,
            updated_at = NOW()
      WHERE league_id = $1 AND status = 'RUNNING'`,
    [leagueId],
  );
}

export function isSleeperSyncDue(lastSuccessfulAt: string | null, lastAttempt: { status: string; completedAt: string | null; startedAt: string } | null): boolean {
  const now = Date.now();
  const ttl = Number(process.env.LEAGUE_SYNC_FRESHNESS_TTL_MS);
  const retry = Number(process.env.LEAGUE_SYNC_FAILURE_RETRY_MS);
  const freshnessMs = Number.isFinite(ttl) && ttl > 0 ? ttl : 15 * 60 * 1000;
  const backoffMs = Number.isFinite(retry) && retry > 0 ? retry : 5 * 60 * 1000;
  if (lastAttempt && (lastAttempt.status === "FAILED" || lastAttempt.status === "PARTIAL") &&
    lastAttempt.completedAt && now - Date.parse(lastAttempt.completedAt) < backoffMs) return false;
  return !lastSuccessfulAt || now - Date.parse(lastSuccessfulAt) >= freshnessMs;
}

export async function synchronizeLeague(userId: string, leagueId: string, options: { ifStale: true }): Promise<{ leagueId: string; run: LeagueSyncRunResponse; sync: LeagueSyncStateResponse } | null>;
export async function synchronizeLeague(userId: string, leagueId: string): Promise<{ leagueId: string; run: LeagueSyncRunResponse; sync: LeagueSyncStateResponse }>;
export async function synchronizeLeague(
  userId: string,
  leagueId: string,
  options?: { ifStale: true },
): Promise<{ leagueId: string; run: LeagueSyncRunResponse; sync: LeagueSyncStateResponse } | null> {
  const started = Date.now();
  logger.info({ leagueId }, "[sleeper] sync requested");
  const lockClient = await pool.connect();
  let runId: string | null = null;
  let league: SyncLeague;
  try {
    league = await loadLeagueForSync(lockClient, userId, leagueId);
    if (!(await acquireLeagueLock(lockClient, leagueId))) {
      logger.info({ leagueId }, "[sleeper] sync already running");
      throw new LeagueDomainError(
        "A synchronization is already running for this league",
        409,
        "SYNC_IN_PROGRESS",
      );
    }
    await failStaleRuns(lockClient, leagueId);
    if (options?.ifStale) {
      const sync = await getLeagueSyncState(lockClient, leagueId);
      if (!isSleeperSyncDue(sync.lastSuccessfulSyncAt, sync.lastAttempt)) {
        logger.info({ leagueId }, "[sleeper] background sync skipped; data is fresh or retry backoff active");
        return null;
      }
    }
    runId = runIdFor();
    await lockClient.query(
      `INSERT INTO league_sync_runs
        (id, league_id, provider, season, week, status, counts, warnings)
       VALUES ($1, $2, 'sleeper', $3, NULL, 'RUNNING', '{}'::jsonb, '[]'::jsonb)`,
      [runId, leagueId, league.season],
    );
    logger.info({ leagueId, runId }, "[sleeper] sync started");
    let payload: SyncPayload;
    try {
      // No database transaction is held while talking to Sleeper.
      payload = await fetchSyncPayload(league);
    } catch (error) {
      await markRunFailedIfRunning(lockClient, runId, errorText(error));
      const run = await loadSyncRun(lockClient, runId);
      logger.warn({ leagueId, durationMs: Date.now() - started, error: run.error }, "[sleeper] sync failed");
      return { leagueId, run, sync: await getLeagueSyncState(lockClient, leagueId) };
    }

    // Reuse the session holding the advisory lock. Acquiring another pool
    // connection here can deadlock when concurrent syncs exhaust the pool.
    const persistClient = lockClient;
    try {
      await persistClient.query("BEGIN");
      const persisted = await persistPayload(persistClient, league, runId, payload);
      const status: LeagueSyncStatus = persisted.warnings.length > 0 ? "PARTIAL" : "SUCCESS";
      // Finalization is part of the same transaction as accepted data. A
      // successful response can therefore never expose a run whose data or
      // last-successful timestamp was only half committed.
      await persistClient.query(
        `UPDATE league_sync_runs SET week = $1 WHERE id = $2 AND status = 'RUNNING'`,
        [payload.week, runId],
      );
      if (status === "SUCCESS") {
        await persistClient.query(
          `UPDATE leagues SET last_successful_import_at = NOW(), updated_at = NOW()
             WHERE id = $1`,
          [league.id],
        );
      }
      await markRun(
        persistClient,
        runId,
        status,
        persisted.counts,
        persisted.warnings,
        null,
        persisted.snapshotId,
        persisted.settingsRevision,
      );
      await persistClient.query("COMMIT");
    } catch (error) {
      await persistClient.query("ROLLBACK").catch(() => undefined);
      // This update is deliberately outside the rolled-back persistence
      // transaction: the failed attempt must remain observable.
      await markRunFailedIfRunning(lockClient, runId, errorText(error));
    }
    const run = await loadSyncRun(lockClient, runId);
    logger.info({ leagueId, status: run.status, durationMs: Date.now() - started, counts: run.counts }, "[sleeper] sync completed");
    return { leagueId, run, sync: await getLeagueSyncState(lockClient, leagueId) };
  } catch (error) {
    // Every failure after run creation must leave a terminal attempt. This
    // covers unexpected persistence/readback errors in addition to the
    // explicitly handled provider and transaction failures above.
    if (runId !== null) {
      await markRunFailedIfRunning(lockClient, runId, errorText(error)).catch(() => undefined);
      try {
        const run = await loadSyncRun(lockClient, runId);
        return { leagueId, run, sync: await getLeagueSyncState(lockClient, leagueId) };
      } catch {
        // If the connection itself failed, let the route's generic service
        // error response surface instead of fabricating synchronization data.
      }
    }
    throw error;
  } finally {
    if (runId === null) {
      // Domain failures before a run exists still release the advisory lock
      // if it was acquired.
      await releaseLeagueLock(lockClient, leagueId);
    } else {
      await releaseLeagueLock(lockClient, leagueId);
    }
    lockClient.release();
  }
}
