// Optional in-process scheduler for the daily ADP refresh. Gated behind
// the ADP_AUTO_UPDATE env flag so a normal `pnpm run dev` doesn't shell out
// to the network on boot. Intended for deployments that don't have a
// separate Scheduled Deployment configured.
//
// Behavior:
//   - On startup (after a short delay), check whether the current
//     adp2025.json is older than ADP_SCHEDULE_MAX_AGE_HOURS (default 24).
//     If so, kick off one update immediately.
//   - Then run again every ADP_SCHEDULE_INTERVAL_HOURS (default 24).
//   - Each run spawns the existing update-adp.mjs script as a child
//     process — we reuse the script so there's a single code path for
//     manual + scheduled runs, and a crash in the fetcher can't take
//     down the API server.

import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "./logger.js";
import { refreshAllUserSnapshots } from "../routes/userAdp.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function scriptPath(): string {
  // Resolve to artifacts/api-server/scripts/update-adp.mjs from either
  // dist/ (prod build) or src/lib/ (dev with tsx).
  const candidates = [
    path.resolve(__dirname, "..", "scripts", "update-adp.mjs"),
    path.resolve(__dirname, "..", "..", "scripts", "update-adp.mjs"),
  ];
  for (const p of candidates) {
    try { statSync(p); return p; } catch { /* try next */ }
  }
  return candidates[0];
}

function adpAgeHours(): number | null {
  const candidates = [
    path.resolve(__dirname, "adp2025.json"),
    path.resolve(__dirname, "..", "src", "data", "adp2025.json"),
    path.resolve(__dirname, "..", "..", "src", "data", "adp2025.json"),
  ];
  for (const p of candidates) {
    try {
      const mtime = statSync(p).mtimeMs;
      return (Date.now() - mtime) / (1000 * 60 * 60);
    } catch { /* try next */ }
  }
  return null;
}

function runUpdate(): void {
  const script = scriptPath();
  logger.info({ script }, "[adp-scheduler] launching update");
  const proc = spawn(process.execPath, [script], {
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  proc.stdout.on("data", c => { stdout += c.toString(); });
  proc.stderr.on("data", c => { stderr += c.toString(); });
  proc.on("exit", code => {
    if (code === 0) {
      logger.info({ stdoutTail: stdout.slice(-500) }, "[adp-scheduler] update succeeded");
    } else {
      logger.warn({ code, stderrTail: stderr.slice(-500) }, "[adp-scheduler] update failed");
    }
  });
}

function runUserSweep(maxAgeHours: number): void {
  refreshAllUserSnapshots(maxAgeHours)
    .then(result => {
      if (result.attempted > 0) {
        logger.info(result, "[adp-scheduler] per-user snapshot sweep done");
      } else {
        logger.debug(result, "[adp-scheduler] per-user snapshot sweep: nothing due");
      }
    })
    .catch(err => {
      logger.warn({ err: err?.message ?? String(err) }, "[adp-scheduler] per-user snapshot sweep failed");
    });
}

export function startAdpScheduler(): void {
  if (process.env.ADP_AUTO_UPDATE !== "1") return;

  const intervalHours = Number(process.env.ADP_SCHEDULE_INTERVAL_HOURS ?? 24);
  const maxAgeHours = Number(process.env.ADP_SCHEDULE_MAX_AGE_HOURS ?? 24);
  const userMaxAgeHours = Number(process.env.ADP_USER_SCHEDULE_MAX_AGE_HOURS ?? maxAgeHours);
  const intervalMs = intervalHours * 60 * 60 * 1000;

  // Kick once on startup if the snapshot is too old.
  setTimeout(() => {
    const age = adpAgeHours();
    if (age === null || age >= maxAgeHours) {
      logger.info({ ageHours: age, maxAgeHours }, "[adp-scheduler] snapshot is stale; running initial update");
      runUpdate();
    } else {
      logger.info({ ageHours: age, maxAgeHours }, "[adp-scheduler] snapshot fresh enough; skipping initial update");
    }
    // Also kick the per-user sweep on startup, with a small additional delay
    // so we don't slam Underdog the moment the server boots.
    setTimeout(() => runUserSweep(userMaxAgeHours), 5_000).unref();
  }, 10_000).unref();

  // Then run on a fixed cadence.
  setInterval(runUpdate, intervalMs).unref();
  setInterval(() => runUserSweep(userMaxAgeHours), intervalMs).unref();
  logger.info({ intervalHours, maxAgeHours, userMaxAgeHours }, "[adp-scheduler] enabled");
}
