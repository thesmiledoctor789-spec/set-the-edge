/**
 * BBM Multi-Season Processor — BBM II (2021), BBM III (2022), BBM V (2024)
 *
 * Single-pass memory-efficient streaming processor.
 * Each row contains the advancement field (playoff_team / made_playoffs),
 * so we don't need a separate advancement-determination step.
 *
 * Memory per team: ~90 bytes (UUID key + Uint8Array value)
 * vs ~300 bytes with the object-based approach.
 *
 * Usage:
 *   node --max-old-space-size=512 scripts/process-bbm-seasons.mjs            # all
 *   node --max-old-space-size=512 scripts/process-bbm-seasons.mjs BBM2       # one
 *   node --max-old-space-size=512 scripts/process-bbm-seasons.mjs BBM3 BBM5  # two
 */

import https from "https";
import http from "http";
import { createInterface } from "readline";
import { writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR   = path.resolve(__dirname, "../artifacts/api-server/src/lib");
const POSITIONS = ["QB", "RB", "WR", "TE"];
const MAX_ROUND = 20;

const TRUE_BASELINES = { playoffs: 16.7, semiFinals: 1.28, finals: 0.08 };

// ─── Season configs ────────────────────────────────────────────────────────────

const BBM3_BASE = "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps";
const BBM5_BASE = "https://storage.googleapis.com/underdog-inc/underblog/2025_Best_Ball_Mania_V";

// Column indices (0-based) for fast targeted parsing (avoids creating all N strings per row)
// BBM II header: draft_id(0), draft_time(1), clock(2), tournament_entry_id(3),
//   tournament_round_number(4), player_name(5), position_name(6), bye_week(7),
//   projection_adp(8), pick_order(9), overall_pick_number(10), team_pick_number(11),
//   pick_points(12), roster_points(13), playoff_team(14)
// BBM III header: draft_id(0), draft_time(1), clock(2), draft_entry_id(3),
//   tournament_entry_id(4), tournament_round_draft_entry_id(5), tournament_round_number(6),
//   player_name(7), position_name(8), bye_week(9), projection_adp(10), pick_order(11),
//   overall_pick_number(12), team_pick_number(13), pick_points(14), roster_points(15), playoff_team(16)
// BBM V header: draft_id(0), user_id(1), username(2), draft_created_time(3),
//   draft_filled_time(4), draft_time(5), draft_completed_time(6), draft_clock(7),
//   draft_entry_id(8), tournament_entry_id(9), tournament_round_draft_entry_id(10),
//   tournament_round_number(11), player_name(12), player_id(13), position_name(14),
//   projection_adp(15), source(16), pick_order(17), overall_pick_number(18),
//   team_pick_number(19), pick_created_time(20), pick_points(21), roster_points(22), made_playoffs(23)

const SEASON_CONFIGS = {
  BBM2: {
    label: "BBM II (2021)",
    year:  2021,
    r1Urls: ["https://assets.underdogfantasy.com/underblog/BBM_II_Data_Dump_Regular_Season_01312022.csv"],
    // playoff_team field in BBM II R1 correctly marks who advanced ("0"=no, id=yes)
    advanceField: "playoff_team",
    r2Urls: null,  // not needed — R1 field is reliable
    // colIdx: { teamId, tnRound, pos, round, advField (or null) }
    colIdx: { teamId: 3, tnRound: 4, pos: 6, round: 11, advField: 14 },
    outFile: "bbmData_BBM2.json",
  },
  BBM3: {
    label: "BBM III (2022)",
    year:  2022,
    r1Urls: [
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_00_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_01_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_02_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_03_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_04_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_05_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_06_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_07_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_08_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_09_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_010_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Regular_Season_Dump_Part_011_01302023.csv`,
    ],
    // playoff_team in BBM III R1 is always 0 — must use R2 (quarterfinals) to determine advancement
    advanceField: null,
    r2Urls: [
      `${BBM3_BASE}/BBM_III_Quarterfinals_Dump_Part_00_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Quarterfinals_Dump_Part_01_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Quarterfinals_Dump_Part_02_01302023.csv`,
    ],
    colIdx: { teamId: 4, tnRound: 6, pos: 8, round: 13, advField: null },
    r2TeamIdCol: 4,  // tournament_entry_id column index in quarterfinals files
    outFile: "bbmData_BBM3.json",
  },
  BBM5: {
    label: "BBM V (2024)",
    year:  2024,
    r1Urls: [`${BBM5_BASE}/best_ball_mania_v_rd1.csv`],
    // made_playoffs in BBM V R1 is unreliable — use rd2 to determine advancement
    advanceField: null,
    r2Urls: [`${BBM5_BASE}/best_ball_mania_v_rd2.csv`],
    colIdx: { teamId: 9, tnRound: 11, pos: 14, round: 19, advField: null },
    r2TeamIdCol: 9,  // tournament_entry_id column index in rd2 file
    outFile: "bbmData_BBM5.json",
  },
};

// ─── CLI args ─────────────────────────────────────────────────────────────────

const args = process.argv.slice(2).filter(a => !a.startsWith("--"));
const dryRun = process.argv.includes("--dry-run");
const seasonsToProcess = args.length > 0 ? args : Object.keys(SEASON_CONFIGS);
console.log(`Seasons to process: ${seasonsToProcess.join(", ")}`);

// ─── Determine if team advanced from raw field value ──────────────────────────

function isAdvanced(raw) {
  if (!raw || raw === "" || raw === "0" || raw === "false" || raw === "False") return false;
  return true;
}

// ─── Targeted column extractor (no full line.split — creates only needed strings) ─

// Returns an array of string values for the specified sorted target column indices.
// Stops parsing as soon as all target columns are found (or line ends).
function extractCols(line, targets) {
  const out = new Array(targets.length).fill('');
  let col = 0, start = 0, ti = 0;
  const maxCol = targets[targets.length - 1];
  for (let i = 0; i <= line.length && ti < targets.length; i++) {
    if (i === line.length || line[i] === ',') {
      if (col === targets[ti]) {
        out[ti] = line.slice(start, i);
        ti++;
      }
      col++;
      start = i + 1;
      if (col > maxCol) break;
    }
  }
  return out;
}

// ─── Streaming CSV helper ──────────────────────────────────────────────────────

// Generic streaming with full split — used for smaller files or when colIdx unknown
function streamCSV(url, onLine) {
  return new Promise((resolve, reject) => {
    let rows = 0;
    let colMap = null;
    let lastLog = Date.now();
    const name = path.basename(url);
    process.stdout.write(`  ⬇  ${name} `);

    const client = url.startsWith("https://") ? https : http;
    client.get(url, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        return;
      }
      const rl = createInterface({ input: res, crlfDelay: Infinity });
      rl.on("line", (line) => {
        if (!colMap) {
          colMap = {};
          line.split(",").forEach((col, i) => { colMap[col.trim()] = i; });
          return;
        }
        const cols = line.split(",");
        if (cols.length < 5) return;
        onLine(cols, colMap);
        rows++;
        if (Date.now() - lastLog > 15000) {
          const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
          process.stdout.write(`\n    ${(rows / 1_000_000).toFixed(1)}M rows | heap ${mem}MB ... `);
          lastLog = Date.now();
        }
      });
      rl.on("close", () => {
        const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
        console.log(`✓ (${rows.toLocaleString()} rows | heap ${mem}MB)`);
        resolve(rows);
      });
      rl.on("error", reject);
      res.on("error", reject);
    }).on("error", reject);
  });
}

// Fast targeted streaming — only extracts the columns we actually need.
// colIdxConfig: { teamId, tnRound, pos, round, advField (or null) }
// advancingSet: Set<string> of advancing team IDs (or null when using advField)
function streamCSVFast(url, colIdxConfig, onRow) {
  const { teamId: cTeam, tnRound: cTnRound, pos: cPos, round: cRound, advField: cAdv } = colIdxConfig;
  // Build sorted target column list for extractCols
  const targetMap = new Map(); // colIndex → field name
  targetMap.set(cTeam, 'teamId');
  targetMap.set(cTnRound, 'tnRound');
  targetMap.set(cPos, 'pos');
  targetMap.set(cRound, 'round');
  if (cAdv !== null) targetMap.set(cAdv, 'advField');
  const sortedTargets = [...targetMap.keys()].sort((a, b) => a - b);
  const fieldNames = sortedTargets.map(i => targetMap.get(i));

  return new Promise((resolve, reject) => {
    let rows = 0;
    let headerSeen = false;
    let lastLog = Date.now();
    const name = path.basename(url);
    process.stdout.write(`  ⬇  ${name} `);

    const client = url.startsWith("https://") ? https : http;
    client.get(url, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        return;
      }
      const rl = createInterface({ input: res, crlfDelay: Infinity });
      rl.on("line", (line) => {
        if (!headerSeen) { headerSeen = true; return; } // skip header
        const vals = extractCols(line, sortedTargets);
        // Map extracted values back to named fields
        const row = {};
        for (let i = 0; i < fieldNames.length; i++) row[fieldNames[i]] = vals[i];
        onRow(row);
        rows++;
        if (Date.now() - lastLog > 15000) {
          const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
          process.stdout.write(`\n    ${(rows / 1_000_000).toFixed(1)}M rows | heap ${mem}MB ... `);
          lastLog = Date.now();
        }
      });
      rl.on("close", () => {
        const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
        console.log(`✓ (${rows.toLocaleString()} rows | heap ${mem}MB)`);
        resolve(rows);
      });
      rl.on("error", reject);
      res.on("error", reject);
    }).on("error", reject);
  });
}

// ─── Single-column extractor stream (for building advancing set efficiently) ───

function streamCSVOneCol(url, colIndex, onValue) {
  return new Promise((resolve, reject) => {
    let rows = 0;
    let headerSeen = false;
    let lastLog = Date.now();
    const name = path.basename(url);
    process.stdout.write(`  ⬇  ${name} `);
    const client = url.startsWith("https://") ? https : http;
    client.get(url, (res) => {
      if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode} for ${url}`)); return; }
      const rl = createInterface({ input: res, crlfDelay: Infinity });
      rl.on("line", (line) => {
        if (!headerSeen) { headerSeen = true; return; }
        const val = extractCols(line, [colIndex])[0];
        if (val) onValue(val.trim());
        rows++;
        if (Date.now() - lastLog > 15000) {
          const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
          process.stdout.write(`\n    ${(rows / 1_000_000).toFixed(1)}M rows | heap ${mem}MB ... `);
          lastLog = Date.now();
        }
      });
      rl.on("close", () => {
        const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
        console.log(`✓ (${rows.toLocaleString()} rows | heap ${mem}MB)`);
        resolve(rows);
      });
      rl.on("error", reject);
      res.on("error", reject);
    }).on("error", reject);
  });
}

// ─── Build advancing Set from R2 files (stream, only extract team IDs) ────────

async function buildAdvancingSet(r2Urls, r2TeamIdCol) {
  const advancing = new Set();
  console.log(`\n  Building advancing set from R2 files...`);
  for (const url of r2Urls) {
    if (r2TeamIdCol !== undefined && r2TeamIdCol !== null) {
      // Fast path: extract only tournament_entry_id column (1 string per row instead of N)
      await streamCSVOneCol(url, r2TeamIdCol, (teamId) => advancing.add(teamId));
    } else {
      // Generic fallback (uses colMap lookup)
      await streamCSV(url, (cols, colMap) => {
        const teamId = cols[colMap["tournament_entry_id"]]?.trim();
        if (teamId) advancing.add(teamId);
      });
    }
  }
  console.log(`  → ${advancing.size.toLocaleString()} advancing team IDs loaded`);
  return advancing;
}

// ─── Process a batch of URL parts (teams are self-contained within each part) ──

async function processBatch(urls, cfg, advancingSet) {
  // teamData: Map<teamId, Uint8Array([QB, RB, WR, TE, advanced(0/1)])>
  const teamData = new Map();

  // roundStats for this batch
  const roundStats = {};
  for (let r = 1; r <= MAX_ROUND; r++) {
    roundStats[r] = {};
    for (const pos of POSITIONS) roundStats[r][pos] = { total: 0, advancing: 0 };
  }

  const posIdx = { QB: 0, RB: 1, WR: 2, TE: 3 };
  const useSet = advancingSet !== null;
  const useFast = !!cfg.colIdx;

  const processRow = (teamId, posStr, roundNum, advRaw) => {
    if (!teamId || !POSITIONS.includes(posStr)) return;
    if (isNaN(roundNum) || roundNum < 1 || roundNum > MAX_ROUND) return;

    // Determine advancement: use advancingSet if available, else R1 field
    let adv;
    if (useSet) {
      adv = advancingSet.has(teamId);
    } else {
      adv = isAdvanced(advRaw ?? "0");
    }

    if (!teamData.has(teamId)) {
      teamData.set(teamId, new Uint8Array(5)); // [QB, RB, WR, TE, advanced]
    }
    const td = teamData.get(teamId);
    if (posIdx[posStr] !== undefined) td[posIdx[posStr]]++;
    if (adv) td[4] = 1;

    const stat = roundStats[roundNum][posStr];
    stat.total++;
    if (adv) stat.advancing++;
  };

  for (const url of urls) {
    if (useFast) {
      // Fast path: extract only 3–5 target columns, avoids creating N strings per row
      await streamCSVFast(url, cfg.colIdx, (row) => {
        const { tnRound, teamId, pos, round, advField } = row;
        if (tnRound && tnRound !== "1") return;
        processRow(teamId?.trim(), pos?.trim(), parseInt(round), advField);
      });
    } else {
      // Generic path (fallback)
      await streamCSV(url, (cols, colMap) => {
        const tnRound = colMap["tournament_round_number"] !== undefined
          ? cols[colMap["tournament_round_number"]]?.trim()
          : null;
        if (tnRound && tnRound !== "1") return;
        const teamId   = cols[colMap["tournament_entry_id"]]?.trim();
        const posStr   = cols[colMap["position_name"]]?.trim();
        const roundNum = parseInt(cols[colMap["team_pick_number"]]?.trim());
        const advRaw   = cfg.advanceField ? cols[colMap[cfg.advanceField]]?.trim() : null;
        processRow(teamId, posStr, roundNum, advRaw);
      });
    }
  }

  // Compact team data → composition map immediately, then free teamData
  const compMap = new Map();
  let batchTeams = 0, batchAdvancing = 0;
  for (const td of teamData.values()) {
    batchTeams++;
    if (td[4]) batchAdvancing++;
    const key = `${td[0]}-${td[1]}-${td[2]}-${td[3]}`;
    if (!compMap.has(key)) compMap.set(key, { total: 0, advancing: 0 });
    const c = compMap.get(key);
    c.total++;
    if (td[4]) c.advancing++;
  }
  teamData.clear();

  return { compMap, roundStats, batchTeams, batchAdvancing };
}

// ─── Merge helper: combine comp maps and round stats ──────────────────────────

function mergeComps(globalComps, batchComps) {
  for (const [key, { total, advancing }] of batchComps.entries()) {
    if (!globalComps.has(key)) globalComps.set(key, { total: 0, advancing: 0 });
    const g = globalComps.get(key);
    g.total    += total;
    g.advancing += advancing;
  }
}

function mergeRoundStats(globalRS, batchRS) {
  for (let r = 1; r <= MAX_ROUND; r++) {
    if (!batchRS[r]) continue;
    for (const pos of POSITIONS) {
      globalRS[r][pos].total     += batchRS[r][pos].total;
      globalRS[r][pos].advancing += batchRS[r][pos].advancing;
    }
  }
}

// ─── Season processor ─────────────────────────────────────────────────────────

async function processSeason(seasonKey) {
  const cfg = SEASON_CONFIGS[seasonKey];
  console.log(`\n${"═".repeat(60)}`);
  console.log(`Processing ${cfg.label}`);
  console.log(`${"═".repeat(60)}`);
  const t0 = Date.now();

  // Global accumulators (only composition-level data — tiny memory footprint)
  const globalComps = new Map();
  const globalRS = {};
  for (let r = 1; r <= MAX_ROUND; r++) {
    globalRS[r] = {};
    for (const pos of POSITIONS) globalRS[r][pos] = { total: 0, advancing: 0 };
  }

  let totalTeams = 0;
  let totalAdvancing = 0;

  // If no inline R1 advance field, build advancing Set from R2 files first
  let advancingSet = null;
  if (cfg.r2Urls) {
    advancingSet = await buildAdvancingSet(cfg.r2Urls, cfg.r2TeamIdCol);
  }

  // Batch size: 2 parts per batch (safe for all season sizes)
  const BATCH_SIZE = 2;
  const urls = cfg.r1Urls;

  for (let i = 0; i < urls.length; i += BATCH_SIZE) {
    const batchUrls = urls.slice(i, i + BATCH_SIZE);
    const batchNum  = Math.floor(i / BATCH_SIZE) + 1;
    const batchTotal = Math.ceil(urls.length / BATCH_SIZE);
    console.log(`\n  Batch ${batchNum}/${batchTotal}`);

    const { compMap, roundStats, batchTeams, batchAdvancing } = await processBatch(batchUrls, cfg, advancingSet);
    mergeComps(globalComps, compMap);
    mergeRoundStats(globalRS, roundStats);
    totalTeams     += batchTeams;
    totalAdvancing += batchAdvancing;

    const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
    console.log(`  → ${batchTeams.toLocaleString()} teams | ${batchAdvancing.toLocaleString()} advancing | heap ${mem}MB`);
    compMap.clear();

    // Hint GC between batches
    if (global.gc) global.gc();
  }

  const advRate = (totalAdvancing / totalTeams * 100).toFixed(2);
  console.log(`\n  Total: ${totalTeams.toLocaleString()} teams | ${totalAdvancing.toLocaleString()} advancing = ${advRate}%`);

  // ── Build output arrays ───────────────────────────────────────────────────

  const round_by_round_rates = {};
  for (let r = 1; r <= MAX_ROUND; r++) {
    const rStats = globalRS[r];
    if (!rStats) continue;
    const entry = {};
    let hasData = false;
    for (const pos of POSITIONS) {
      const { total, advancing: adv } = rStats[pos];
      if (total >= 200) {
        entry[pos] = parseFloat((adv / total * 100).toFixed(2));
        hasData = true;
      } else {
        entry[pos] = null;
      }
    }
    if (hasData) round_by_round_rates[r] = entry;
  }

  const compositionsList = [];
  for (const [key, { total, advancing: adv }] of globalComps.entries()) {
    if (total < 20) continue;
    const [qb, rb, wr, te] = key.split("-").map(Number);
    compositionsList.push({
      build:       key,
      qbCount:     qb,
      rbCount:     rb,
      wrCount:     wr,
      teCount:     te,
      sampleSize:  total,
      advancing:   adv,
      advanceRate: parseFloat((adv / total * 100).toFixed(2)),
    });
  }
  compositionsList.sort((a, b) => b.sampleSize - a.sampleSize);

  const elapsedSec = Math.round((Date.now() - t0) / 1000);
  const output = {
    meta: {
      version:         "1.0",
      season:          seasonKey,
      label:           cfg.label,
      year:            cfg.year,
      total_teams:     totalTeams,
      advancing_teams: totalAdvancing,
      advance_rate:    parseFloat(advRate),
      unique_builds:   compositionsList.length,
      processing_time_sec: elapsedSec,
      generated_at:    new Date().toISOString(),
    },
    true_baselines:      TRUE_BASELINES,
    round_by_round_rates,
    compositions:        compositionsList,
  };

  const outPath = path.join(OUT_DIR, cfg.outFile);
  if (!dryRun) {
    await writeFile(outPath, JSON.stringify(output, null, 2));
    console.log(`  ✅ Saved → ${cfg.outFile} (${elapsedSec}s)`);
  } else {
    console.log(`  [dry-run] Would save → ${cfg.outFile} (${elapsedSec}s)`);
    console.log(`  Teams: ${totalTeams.toLocaleString()} | Builds: ${compositionsList.length} | Advance: ${advRate}%`);
  }

  return output;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

const t0 = Date.now();
console.log(`\nBBM Multi-Season Processor — ${new Date().toISOString()}`);
console.log(`Output dir: ${OUT_DIR}\n`);

for (const key of seasonsToProcess) {
  if (!SEASON_CONFIGS[key]) {
    console.error(`Unknown season: ${key}. Valid: ${Object.keys(SEASON_CONFIGS).join(", ")}`);
    continue;
  }
  await processSeason(key);
}

const totalSec = Math.round((Date.now() - t0) / 1000);
console.log(`\n${"═".repeat(60)}`);
console.log(`All done in ${totalSec}s`);
