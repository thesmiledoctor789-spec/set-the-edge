#!/usr/bin/env node
// Fetches a fresh ADP snapshot and atomically writes it to
// `src/data/adp2025.json` + a timestamped backup under `src/data/adp-backups/`.
// Designed to run daily via Replit Scheduled Deployment or any cron.
//
// Source: the public FantasyCalc redraft consensus
// (https://api.fantasycalc.com/values/current?...). Underdog does not publish
// a public ADP API, so we use FantasyCalc's consensus ranking as a stand-in.
// Override with ADP_SOURCE_URL if you point this at a different source — the
// parser in parseAdpSource.mjs handles the FantasyCalc shape only, so a new
// source needs a new normalizer.
//
// Safety guarantees:
//  - If the fetch fails, the previous canonical adp2025.json is left untouched.
//  - We only overwrite the canonical file after a successful parse that
//    produced a non-empty list with sensible player names.
//  - Every successful run leaves a timestamped backup behind so we can roll
//    back manually.
//
// Manual run:    pnpm --filter @workspace/api-server run update-adp
// Inspect diff:  open the printed diff log file.

import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { normalizeFantasyCalc, computeMovers } from "./parseAdpSource.mjs";

const NORMALIZERS = {
  fantasycalc: normalizeFantasyCalc,
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARTIFACT_DIR = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ARTIFACT_DIR, "src", "data");
const CANONICAL = path.join(DATA_DIR, "adp2025.json");
const BACKUP_DIR = path.join(DATA_DIR, "adp-backups");
const DIST_COPY = path.join(ARTIFACT_DIR, "dist", "adp2025.json");

const DEFAULT_SOURCE_URL = "https://api.fantasycalc.com/values/current?isDynasty=false&numQbs=1&numTeams=12&ppr=0.5";
const DEFAULT_SOURCE_LABEL = "FantasyCalc consensus (half-PPR redraft)";
const DEFAULT_SOURCE_FORMAT = "fantasycalc";

const SOURCE_URL = process.env.ADP_SOURCE_URL ?? DEFAULT_SOURCE_URL;
const SOURCE_LABEL = process.env.ADP_SOURCE_LABEL ?? DEFAULT_SOURCE_LABEL;
let SOURCE_FORMAT = (process.env.ADP_SOURCE_FORMAT ?? DEFAULT_SOURCE_FORMAT).toLowerCase();
// Legacy guard: the "underdog" format was removed along with the Underdog
// API integration. Fall back to FantasyCalc instead of failing the update.
if (SOURCE_FORMAT === "underdog") {
  console.warn('[adp] ADP_SOURCE_FORMAT="underdog" is no longer supported (Underdog integration removed); falling back to "fantasycalc"');
  SOURCE_FORMAT = DEFAULT_SOURCE_FORMAT;
}
const MOVER_THRESHOLD = Number(process.env.ADP_MOVER_THRESHOLD ?? 5);
const LIMIT = Number(process.env.ADP_LIMIT ?? 250);

function isoStamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function loadPrevious() {
  try {
    const text = await readFile(CANONICAL, "utf-8");
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch { /* no prior snapshot */ }
  return [];
}

async function fetchSource(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "bbm-draft-assistant/adp-updater" },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Source returned HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function looksSane(list) {
  if (!Array.isArray(list) || list.length < 50) return false;
  // Top 3 should all be skill positions (QB/RB/WR/TE) with non-empty names.
  return list.slice(0, 3).every(p =>
    p && typeof p.name === "string" && p.name.length > 1 &&
    ["QB","RB","WR","TE"].includes(p.position)
  );
}

async function main() {
  console.log(`[adp] fetching from ${SOURCE_URL} (format: ${SOURCE_FORMAT}, label: ${SOURCE_LABEL})`);
  const previous = await loadPrevious();
  console.log(`[adp] previous snapshot: ${previous.length} players`);

  let raw;
  try {
    raw = await fetchSource(SOURCE_URL);
  } catch (err) {
    console.error(`[adp] fetch failed: ${err.message ?? err}`);
    console.error(`[adp] keeping previous snapshot intact (${previous.length} players)`);
    process.exit(1);
  }

  const normalizer = NORMALIZERS[SOURCE_FORMAT];
  if (!normalizer) {
    console.error(`[adp] unknown ADP_SOURCE_FORMAT="${SOURCE_FORMAT}" (expected one of: ${Object.keys(NORMALIZERS).join(", ")})`);
    console.error(`[adp] keeping previous snapshot intact`);
    process.exit(1);
  }

  let normalized;
  try {
    normalized = normalizer(raw, { limit: LIMIT });
  } catch (err) {
    console.error(`[adp] parse failed (format=${SOURCE_FORMAT}): ${err.message ?? err}`);
    console.error(`[adp] keeping previous snapshot intact`);
    process.exit(1);
  }

  if (!looksSane(normalized)) {
    console.error(`[adp] parsed list failed sanity check (got ${normalized.length} players)`);
    console.error(`[adp] keeping previous snapshot intact`);
    process.exit(1);
  }

  // Backup current canonical (if it exists) before we overwrite.
  await mkdir(BACKUP_DIR, { recursive: true });
  if (existsSync(CANONICAL)) {
    const backupPath = path.join(BACKUP_DIR, `adp2025-${isoStamp()}.json`);
    await writeFile(backupPath, JSON.stringify(previous, null, 2));
    console.log(`[adp] backup written: ${path.relative(ARTIFACT_DIR, backupPath)}`);
  }

  // Atomic write: write to a tmp file in the same directory, then rename.
  const tmpPath = `${CANONICAL}.tmp-${process.pid}`;
  await writeFile(tmpPath, JSON.stringify(normalized, null, 2));
  await rename(tmpPath, CANONICAL);
  console.log(`[adp] wrote ${normalized.length} players → ${path.relative(ARTIFACT_DIR, CANONICAL)}`);

  // Persist the source label next to the data so the running server can
  // surface accurate provenance (read by api-server at startup via env, or
  // by an out-of-band reload). We write it as a sibling JSON for inspection.
  const labelPath = path.join(DATA_DIR, "adp-source.json");
  await writeFile(labelPath, JSON.stringify({
    label: SOURCE_LABEL,
    sourceUrl: SOURCE_URL,
    fetchedAt: new Date().toISOString(),
    playerCount: normalized.length,
  }, null, 2));

  // Also refresh the dist/ copy if a build already exists, so a running server
  // can hot-reload without a rebuild.
  if (existsSync(path.dirname(DIST_COPY))) {
    try {
      await writeFile(DIST_COPY, JSON.stringify(normalized, null, 2));
      console.log(`[adp] refreshed dist copy: ${path.relative(ARTIFACT_DIR, DIST_COPY)}`);
    } catch (err) {
      console.warn(`[adp] could not refresh dist copy: ${err.message ?? err}`);
    }
  }

  // Movers report.
  const movers = computeMovers(previous, normalized, { threshold: MOVER_THRESHOLD });
  if (previous.length === 0) {
    console.log(`[adp] no previous snapshot; skipping mover report`);
  } else {
    console.log(`[adp] movers (≥${MOVER_THRESHOLD} picks or new/dropped): ${movers.length}`);
    for (const m of movers.slice(0, 30)) {
      if (m.kind === "new") {
        console.log(`  + NEW   ${m.name.padEnd(28)} ${m.position}  → ${m.to}`);
      } else if (m.kind === "dropped") {
        console.log(`  - DROP  ${m.name.padEnd(28)} ${m.position}  was ${m.from}`);
      } else {
        const arrow = m.delta > 0 ? "▲" : "▼";
        console.log(`  ${arrow} ${m.name.padEnd(28)} ${m.position}  ${m.from} → ${m.to}  (Δ${m.delta > 0 ? "+" : ""}${m.delta})`);
      }
    }
    if (movers.length > 30) console.log(`  … and ${movers.length - 30} more`);
  }

  // Write the diff log alongside the backups so we can grep later.
  if (previous.length > 0) {
    const diffPath = path.join(BACKUP_DIR, `movers-${isoStamp()}.json`);
    await writeFile(diffPath, JSON.stringify({ thresholdPicks: MOVER_THRESHOLD, count: movers.length, movers }, null, 2));
    console.log(`[adp] diff log: ${path.relative(ARTIFACT_DIR, diffPath)}`);
  }

  console.log(`[adp] done.`);
}

main().catch(err => {
  console.error(`[adp] unexpected error:`, err);
  process.exit(1);
});
