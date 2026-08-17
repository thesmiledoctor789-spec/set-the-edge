// Daily in-process refresh of season-long player props from SportsGameOdds
// (the production live provider). Seeds compiled lines on first boot
// (regardless of provider), then refreshes ~15s after boot and every
// REFRESH_INTERVAL_MS (24h). Daily — NOT near SGO's ~10min data refresh —
// because the free-tier budget is 2,500 entities/MONTH; frequent polling would
// exhaust it. Disabled (with a single warning) when SPORTSGAMEODDS_API_KEY is
// not set. Failures are logged; the next run still happens. The Odds API module
// remains intact but DORMANT (no scheduled polls).

import { logger } from "../logger.js";
import { REFRESH_INTERVAL_MS } from "./config.js";
import { refreshPlayerProps, seedIfEmpty } from "./refresh.js";

let started = false;
let inFlight = false;

async function runOnce(trigger: string): Promise<void> {
  if (inFlight) {
    logger.warn({ trigger }, "[player-props] refresh already in flight; skipping");
    return;
  }
  inFlight = true;
  try {
    const { rows } = await refreshPlayerProps();
    logger.info({ trigger, rows }, "[player-props] scheduled refresh finished");
  } catch (err) {
    logger.error({ err, trigger }, "[player-props] scheduled refresh failed");
  } finally {
    inFlight = false;
  }
}

/** Exposed so the manual admin refresh endpoint shares no-overlap guarding. */
export async function triggerRefresh(trigger: string): Promise<void> {
  await runOnce(trigger);
}

export function startPlayerPropsScheduler(): void {
  if (started) return;
  started = true;

  // Seed compiled lines if the table is empty (e.g. a fresh production DB),
  // regardless of whether the live provider is configured.
  seedIfEmpty().catch((err) =>
    logger.error({ err }, "[player-props] seed-if-empty failed"),
  );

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
}
