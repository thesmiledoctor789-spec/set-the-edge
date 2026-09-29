import { pool } from "@workspace/db";
import { failStaleRuns, synchronizeLeague } from "./leagueSync";
import { marketBulkEligibility, syncMarketValues } from "./marketValues";
import { logger } from "./logger";
import { resolveMarketValueContext } from "./marketValueContext";

export type SyncDecision = "SYNC_ELIGIBLE" | "SYNC_NOT_NEEDED" | "SYNC_ALREADY_RUNNING" | "SYNC_STARTED" | "SYNC_COMPLETED" | "SYNC_FAILED";
export interface ProviderStatus {
  state: SyncDecision;
  lastSuccessfulAt: string | null;
  lastAttempt: { id: string; status: string; startedAt: string; completedAt: string | null; error: string | null; counts: Record<string, number> } | null;
  retryAt: string | null;
}
export interface BackgroundLeagueStatus {
  leagueId: string;
  sleeper: ProviderStatus;
  statsguy: ProviderStatus;
}
export interface BackgroundSyncStatus {
  leagues: BackgroundLeagueStatus[];
  market: { lastSuccessfulAt: string | null; retryAt: string | null; running: boolean; lastAttempt: ProviderStatus["lastAttempt"] };
}

const sleeperJobs = new Map<string, Promise<void>>();
let marketJob: Promise<void> | null = null;
/** Same-process admission; advisory locks inside provider services cover other processes/manual routes. */
export function startDeduplicatedJob(key: string, jobs: Map<string, Promise<void>>, task: () => Promise<void>): boolean {
  if (jobs.has(key)) return false;
  const job = Promise.resolve().then(task).finally(() => { jobs.delete(key); });
  jobs.set(key, job);
  return true;
}
const sleeperTtl = () => {
  const value = Number(process.env.LEAGUE_SYNC_FRESHNESS_TTL_MS);
  return Number.isFinite(value) && value > 0 ? value : 15 * 60 * 1000;
};
const failureBackoff = () => {
  const value = Number(process.env.LEAGUE_SYNC_FAILURE_RETRY_MS);
  return Number.isFinite(value) && value > 0 ? value : 5 * 60 * 1000;
};
const iso = (value: Date | string | null) => value ? new Date(value).toISOString() : null;

/** Pure admission decision. Failed attempts do not advance successful freshness. */
export function decideSleeperSync(lastSuccess: string | null, attempt: ProviderStatus["lastAttempt"], now = Date.now(), ttl = sleeperTtl()): { state: SyncDecision; retryAt: string | null } {
  if (attempt?.status === "RUNNING")
    return { state: "SYNC_ALREADY_RUNNING", retryAt: null };
  if (attempt?.status === "PARTIAL" && attempt.completedAt &&
      now - Date.parse(attempt.completedAt) < failureBackoff())
    return { state: "SYNC_NOT_NEEDED", retryAt: new Date(Date.parse(attempt.completedAt) + failureBackoff()).toISOString() };
  if (attempt?.status === "FAILED" && (attempt.completedAt ?? attempt.startedAt) &&
      now - Date.parse(attempt.completedAt ?? attempt.startedAt) < failureBackoff())
    return { state: "SYNC_FAILED", retryAt: new Date(Date.parse(attempt.completedAt ?? attempt.startedAt) + failureBackoff()).toISOString() };
  if (lastSuccess && now - Date.parse(lastSuccess) < ttl)
    return { state: "SYNC_NOT_NEEDED", retryAt: new Date(Date.parse(lastSuccess) + ttl).toISOString() };
  return { state: "SYNC_ELIGIBLE", retryAt: null };
}

interface Row {
  id: string;
  provider: string;
  settings_id: string | null;
  season: string;
  ppr_value: string | number | null;
  team_count: number | null;
  qb_slots: number | null;
  superflex: boolean | null;
  settings_values: unknown;
  last_success: Date | null;
  run_id: string | null;
  run_status: string | null;
  run_started: Date | null;
  run_completed: Date | null;
  run_error: string | null;
  run_counts: Record<string, number> | null;
}

/** The membership join is the authorization boundary for both GET and POST. */
export async function getBackgroundLeagueStatus(userId: string): Promise<BackgroundSyncStatus> {
  const query =
    `SELECT l.id, l.provider, l.season, settings.id AS settings_id,
            settings.ppr_value, settings.team_count, settings.qb_slots, settings.superflex, settings.values AS settings_values,
            success.completed_at AS last_success,
            attempt.id AS run_id, attempt.status AS run_status, attempt.started_at AS run_started,
            attempt.completed_at AS run_completed, attempt.error AS run_error, attempt.counts AS run_counts
       FROM user_leagues ul JOIN leagues l ON l.id = ul.league_id
       LEFT JOIN LATERAL (SELECT id, ppr_value, team_count, qb_slots, superflex, values FROM league_settings_versions WHERE league_id = l.id ORDER BY revision DESC LIMIT 1) settings ON TRUE
       LEFT JOIN LATERAL (SELECT completed_at FROM league_sync_runs WHERE league_id = l.id AND status = 'SUCCESS' ORDER BY completed_at DESC LIMIT 1) success ON TRUE
       LEFT JOIN LATERAL (SELECT id, status, started_at, completed_at, error, counts FROM league_sync_runs WHERE league_id = l.id ORDER BY started_at DESC, id DESC LIMIT 1) attempt ON TRUE
       WHERE ul.clerk_user_id = $1 ORDER BY l.id`;
  let rows = await pool.query<Row>(query, [userId]);
  // Session locks are released by PostgreSQL when a worker dies. Reconcile
  // orphaned RUNNING attempts before reporting status; elapsed time alone
  // cannot distinguish a slow live sync from a crashed worker.
  let recovered = false;
  for (const row of rows.rows) {
    if (row.provider !== "sleeper" || row.run_status !== "RUNNING") continue;
    const client = await pool.connect();
    let locked = false;
    try {
      const result = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS locked", [row.id]);
      locked = result.rows[0]?.locked === true;
      if (locked) {
        await failStaleRuns(client, row.id);
        recovered = true;
      }
    } finally {
      if (locked) await client.query("SELECT pg_advisory_unlock(hashtext($1))", [row.id]).catch(() => undefined);
      client.release();
    }
  }
  if (recovered) rows = await pool.query<Row>(query, [userId]);
  const bulk = await marketBulkEligibility();
  const leagues = rows.rows.map((row) => {
    const run = row.run_id && row.run_started ? {
      id: row.run_id, status: row.run_status!, startedAt: iso(row.run_started)!,
      completedAt: iso(row.run_completed), error: row.run_error, counts: row.run_counts ?? {},
    } : null;
    const sleeper = decideSleeperSync(iso(row.last_success), run);
    const eligibleMarket = row.provider === "sleeper" && row.settings_id !== null &&
      resolveMarketValueContext({ league: { season: row.season, settings: {
        pprValue: row.ppr_value === null ? null : Number(row.ppr_value),
        teamCount: row.team_count, qbSlots: row.qb_slots,
        superflex: row.superflex, values: row.settings_values,
      } } }).context !== null;
    const marketState: SyncDecision = !eligibleMarket || bulk.retryAt
      ? "SYNC_NOT_NEEDED" : bulk.running || marketJob ? "SYNC_ALREADY_RUNNING" : "SYNC_ELIGIBLE";
    return {
      leagueId: row.id,
      sleeper: {
        state: row.provider !== "sleeper" ? "SYNC_NOT_NEEDED" as const
          : sleeperJobs.has(row.id) ? "SYNC_ALREADY_RUNNING" as const : sleeper.state,
        lastSuccessfulAt: iso(row.last_success), lastAttempt: run, retryAt: sleeper.retryAt,
      },
      statsguy: {
        state: bulk.lastAttempt?.status === "FAILED" && bulk.retryAt && eligibleMarket ? "SYNC_FAILED" as const : marketState,
        lastSuccessfulAt: bulk.lastSuccessfulAt, lastAttempt: bulk.lastAttempt, retryAt: bulk.retryAt,
      },
    };
  });
  return { leagues, market: { ...bulk, running: bulk.running || !!marketJob } };
}

/** Admission is nonblocking: existing advisory locks are the cross-process authority. */
export async function requestBackgroundLeagueSync(userId: string): Promise<BackgroundSyncStatus> {
  const result = await getBackgroundLeagueStatus(userId);
  for (const league of result.leagues) {
    if (league.sleeper.state !== "SYNC_ELIGIBLE" || sleeperJobs.has(league.leagueId)) {
      logger.info({ leagueId: league.leagueId, state: league.sleeper.state }, "[sleeper] background sync skipped");
      continue;
    }
    const id = league.leagueId;
    startDeduplicatedJob(id, sleeperJobs, async () => {
      try {
        const outcome = await synchronizeLeague(userId, id, { ifStale: true });
        if (outcome) logger.info({ leagueId: id, status: outcome.run.status, counts: outcome.run.counts }, "[sleeper] background sync finished");
      } catch (error) {
        logger.error({ err: error, leagueId: id }, "[sleeper] background sync failed");
      }
    });
  }
  const marketLeague = result.leagues.find((league) => league.statsguy.state === "SYNC_ELIGIBLE" && !marketJob);
  if (marketLeague) {
    const id = marketLeague.leagueId;
    marketJob = Promise.resolve().then(async () => {
      try {
        const outcome = await syncMarketValues(userId, id);
        logger.info({ leagueId: id, status: outcome.latestAttempt?.status, recordsAccepted: outcome.latestAttempt?.recordsAccepted }, "[statsguy] background sync finished");
      } catch (error) {
        logger.error({ err: error, leagueId: id }, "[statsguy] background sync failed");
      }
    }).finally(() => { marketJob = null; });
  }
  return {
    ...result,
    leagues: result.leagues.map((league) => ({
      ...league,
      sleeper: { ...league.sleeper, state: league.sleeper.state === "SYNC_ELIGIBLE" && sleeperJobs.has(league.leagueId)
        ? "SYNC_STARTED" : league.sleeper.state },
      statsguy: { ...league.statsguy, state: league.leagueId === marketLeague?.leagueId
        ? "SYNC_STARTED" : league.statsguy.state === "SYNC_ELIGIBLE"
        ? "SYNC_ALREADY_RUNNING" : league.statsguy.state },
    })),
  };
}