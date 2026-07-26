// Hourly in-process refresh of season win-total odds. Runs once shortly
// after boot, then every REFRESH_INTERVAL_MS. Failures are logged and the
// next scheduled run still happens.

import { logger } from "../logger.js";
import { REFRESH_INTERVAL_MS } from "./config.js";
import { refreshSeasonWinOdds, seedIfEmpty } from "./refresh.js";

let started = false;
let inFlight = false;

async function runOnce(trigger: string): Promise<void> {
  if (inFlight) {
    logger.warn({ trigger }, "[win-odds] refresh already in flight; skipping");
    return;
  }
  inFlight = true;
  try {
    const { rows } = await refreshSeasonWinOdds();
    logger.info({ trigger, rows }, "[win-odds] scheduled refresh finished");
  } catch (err) {
    logger.error({ err, trigger }, "[win-odds] scheduled refresh failed");
  } finally {
    inFlight = false;
  }
}

export function startWinOddsScheduler(): void {
  if (started) return;
  started = true;

  // Seed compiled lines if the table is empty (e.g. a fresh production DB),
  // regardless of whether the live provider is configured.
  seedIfEmpty().catch((err) =>
    logger.error({ err }, "[win-odds] seed-if-empty failed"),
  );

  if (!process.env.ODDS_API_KEY) {
    logger.warn("[win-odds] ODDS_API_KEY not set; win-odds scheduler disabled");
    return;
  }

  // Small delay so boot isn't blocked and logs stay readable.
  setTimeout(() => void runOnce("startup"), 10_000);
  const timer = setInterval(() => void runOnce("interval"), REFRESH_INTERVAL_MS);
  timer.unref?.();
  logger.info(
    { intervalMinutes: REFRESH_INTERVAL_MS / 60_000 },
    "[win-odds] scheduler started",
  );
}
