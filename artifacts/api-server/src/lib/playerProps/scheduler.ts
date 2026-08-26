// Daily in-process refresh of season-long player props from SportsGameOdds
// (the production live provider). Seeds compiled lines on first boot
// (regardless of provider), then refreshes ~15s after boot and every
// REFRESH_INTERVAL_MS (24h). Daily — NOT near SGO's ~10min data refresh —
// because the free-tier budget is 2,500 entities/MONTH; frequent polling would
// exhaust it. Disabled (with a single warning) when SPORTSGAMEODDS_API_KEY is
// not set. Failures are logged; the next run still happens. The Odds API module
// remains intact but DORMANT (no scheduled polls).

import { logger } from "../logger.js";
import { pool } from "@workspace/db";
import {
  REFRESH_INTERVAL_MS,
  BETTINGPROS_REFRESH_HOUR_UTC,
  BETTINGPROS_STARTUP_STALE_HOURS,
} from "./config.js";
import {
  refreshPlayerProps,
  refreshBettingPros,
  bettingProsDatasetAgeHours,
  seedIfEmpty,
} from "./refresh.js";
import {
  refreshWeeklyOdds,
  type WeeklyRefreshResult,
} from "./weekly.js";

let started = false;

// SHARED serialization (architect fix 3): SGO and BettingPros refreshes must
// never interleave — their commits touch the same table, unmatched table, and
// in-memory diagnostics. A single tail-promise mutex serializes ALL refreshes
// (SGO + BP) against one another; the next refresh awaits the previous one's
// completion instead of running concurrently. This subsumes the old per-source
// booleans: overlapping same-type runs are naturally chained too.
let refreshChain: Promise<unknown> = Promise.resolve();

/** Enqueue `task` to run after any in-flight refresh completes (serialized). */
function enqueueRefresh<T>(task: () => Promise<T>): Promise<T> {
  const run = refreshChain.then(task, task);
  // Keep the chain alive even if a task rejects.
  refreshChain = run.catch(() => {});
  return run;
}

/**
 * Cross-process SportsGameOdds mutex. The autoscale API and the one-shot
 * Scheduled Deployment run in separate processes, so the old promise-chain
 * alone could not prevent overlapping provider calls.
 */
async function withSgoAdvisoryLock<T>(
  task: () => Promise<T>,
): Promise<T | null> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required for the SportsGameOdds refresh lock");
  }
  const client = await pool.connect();
  let locked = false;
  try {
    const result = await client.query<{ locked: boolean }>(
      `SELECT pg_try_advisory_lock(hashtext('sportsgameodds_refresh')) AS locked`,
    );
    locked = result.rows[0]?.locked === true;
    if (!locked) return null;
    return await task();
  } finally {
    if (locked) {
      await client
        .query(`SELECT pg_advisory_unlock(hashtext('sportsgameodds_refresh'))`)
        .catch((err) =>
          logger.error({ err }, "[player-props] failed to release SGO refresh lock"),
        );
    }
    client.release();
  }
}

async function runOnce(trigger: string): Promise<void> {
  return enqueueRefresh(async () => {
    try {
      const result = await withSgoAdvisoryLock(() => refreshPlayerProps());
      if (!result) {
        logger.info(
          { trigger },
          "[player-props] refresh skipped; another SGO refresh owns the lock",
        );
        return;
      }
      const { rows } = result;
      logger.info({ trigger, rows }, "[player-props] scheduled refresh finished");
    } catch (err) {
      logger.error({ err, trigger }, "[player-props] scheduled refresh failed");
    }
  });
}

/** Exposed so the manual admin refresh endpoint shares no-overlap guarding. */
export async function triggerRefresh(trigger: string): Promise<void> {
  await runOnce(trigger);
}

// ── BettingPros daily refresh (aggregator source) ────────────────────────────

async function runBettingProsOnce(trigger: string): Promise<void> {
  return enqueueRefresh(async () => {
    try {
      const { committed, rows } = await refreshBettingPros();
      logger.info(
        { trigger, committed, rows },
        "[player-props][bp] scheduled refresh finished",
      );
    } catch (err) {
      logger.error({ err, trigger }, "[player-props][bp] scheduled refresh failed");
    }
  });
}

/** Exposed so the manual admin BettingPros refresh shares no-overlap guarding. */
export async function triggerBettingProsRefresh(trigger: string): Promise<void> {
  await runBettingProsOnce(trigger);
}

// ── Weekly board refresh (Milestone 2) ───────────────────────────────────────
//
// Routes through the SAME shared refresh mutex so weekly/BP/SGO-season
// refreshes never interleave (their commits and the SGO request spacing are
// shared). A small number of scheduled runs per day (config), plus an admin
// trigger. Honest status + exponential backoff live inside refreshWeeklyOdds.

export type WeeklyTriggerResult =
  | WeeklyRefreshResult
  | { committed: false; rows: 0; status: "already_running" };

async function runWeeklyOnce(trigger: string): Promise<WeeklyTriggerResult> {
  return enqueueRefresh(async () => {
    const result = await withSgoAdvisoryLock(() => refreshWeeklyOdds());
    if (!result) {
      logger.info(
        { trigger },
        "[weekly-odds] refresh skipped; another SGO refresh owns the lock",
      );
      return { committed: false, rows: 0, status: "already_running" };
    }
    logger.info(
      { trigger, committed: result.committed, rows: result.rows, status: result.status },
      "[weekly-odds] refresh finished",
    );
    return result;
  });
}

/** Exposed so the manual admin weekly refresh shares the mutex + no-overlap. */
export async function triggerWeeklyRefresh(
  trigger: string,
): Promise<WeeklyTriggerResult> {
  return runWeeklyOnce(trigger);
}

/** Milliseconds until the next occurrence of the given UTC hour (0-23). */
export function msUntilNextUtcHour(hourUtc: number, now: Date = new Date()): number {
  const next = new Date(now);
  next.setUTCHours(hourUtc, 0, 0, 0);
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

function scheduleBettingPros(): void {
  // Run once on startup ONLY if the dataset is empty or stale (>26h) — avoid
  // hammering BettingPros on frequent restarts.
  void bettingProsDatasetAgeHours()
    .then((ageHours) => {
      if (ageHours === null || ageHours > BETTINGPROS_STARTUP_STALE_HOURS) {
        logger.info(
          { ageHours },
          "[player-props][bp] dataset empty/stale on startup; refreshing",
        );
        // Small delay so boot isn't blocked.
        setTimeout(() => void runBettingProsOnce("startup"), 20_000);
      } else {
        logger.info(
          { ageHours },
          "[player-props][bp] dataset fresh on startup; skipping refresh",
        );
      }
    })
    .catch((err) =>
      logger.error({ err }, "[player-props][bp] startup staleness check failed"),
    );

  // Daily at the configured UTC hour, then every 24h.
  const firstDelay = msUntilNextUtcHour(BETTINGPROS_REFRESH_HOUR_UTC);
  setTimeout(() => {
    void runBettingProsOnce("daily");
    const timer = setInterval(
      () => void runBettingProsOnce("daily"),
      REFRESH_INTERVAL_MS,
    );
    timer.unref?.();
  }, firstDelay).unref?.();

  logger.info(
    { refreshHourUtc: BETTINGPROS_REFRESH_HOUR_UTC, firstDelayHours: firstDelay / 3_600_000 },
    "[player-props][bp] daily refresh scheduled",
  );
}

export function startPlayerPropsScheduler(): void {
  if (started) return;
  started = true;

  // Seed compiled lines if the table is empty (e.g. a fresh production DB),
  // regardless of whether the live provider is configured.
  seedIfEmpty().catch((err) =>
    logger.error({ err }, "[player-props] seed-if-empty failed"),
  );

  // BettingPros (aggregator) daily refresh — no secret required, so it runs
  // independently of the SGO key.
  scheduleBettingPros();

  if (!process.env.SPORTSGAMEODDS_API_KEY) {
    logger.warn(
      "[player-props] SPORTSGAMEODDS_API_KEY not set; live refresh disabled (seed/admin only)",
    );
    return;
  }

  // Small delay so boot isn't blocked and logs stay readable.
  setTimeout(() => void runOnce("startup"), 15_000);
  const timer = setInterval(() => void runOnce("interval"), REFRESH_INTERVAL_MS);
  timer.unref?.();
  logger.info(
    { intervalHours: REFRESH_INTERVAL_MS / 3_600_000 },
    "[player-props] scheduler started",
  );

  // Weekly odds are intentionally NOT scheduled in this autoscale process.
  // A one-shot Replit Scheduled Deployment invokes triggerWeeklyRefresh through
  // src/weeklyRefreshJob.ts. The admin route remains an explicit manual trigger.
}
