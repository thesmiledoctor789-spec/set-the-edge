// Daily in-process refresh of season-long player props. Seeds compiled lines
// on first boot (regardless of provider), then refreshes ~15s after boot and
// every REFRESH_INTERVAL_MS. Disabled (with a single warning) when
// ODDS_API_KEY is not set. Failures are logged; the next run still happens.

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

  if (!process.env.ODDS_API_KEY) {
    logger.warn(
      "[player-props] ODDS_API_KEY not set; player-props scheduler disabled",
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
