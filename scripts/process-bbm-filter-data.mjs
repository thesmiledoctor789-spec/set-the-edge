/**
 * BBM Filter Data Processor (memory-efficient version)
 *
 * Streams each BBM season CSV from GCS and builds a compact per-team
 * filter dataset. Instead of composition totals, records WHICH ROUND
 * each position was drafted (wr1_round, wr2_round, qb1_round, etc.)
 * so the filter engine can answer queries like "WR1 taken in round ≤ 2".
 *
 * Memory-efficient design:
 * - teamIndexMap: Map<string, uint32> (just an integer index per teamId)
 * - pickGridFlat: Uint8Array of (MAX_TEAMS × 18) — pickGrid[teamIdx][round-1]
 *   Value at each slot = posCode+1 (0=empty,1=QB,2=RB,3=WR,4=TE)
 * - Per-team adv is stored separately as Uint8Array(MAX_TEAMS)
 * - BBM4 also uses draftIndexMap + teamDraftIdx + teamRosterPts
 *
 * Output format per season: one JSON file with base64-encoded binary.
 * Each team is 18 bytes in the output (see BYTES_PER_TEAM / FIELD_IDX).
 *
 * Usage:
 *   node --max-old-space-size=4096 scripts/process-bbm-filter-data.mjs
 *   node --max-old-space-size=4096 scripts/process-bbm-filter-data.mjs BBM5
 *   node --max-old-space-size=4096 scripts/process-bbm-filter-data.mjs --dry-run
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
const POS_CODE  = { QB: 1, RB: 2, WR: 3, TE: 4 }; // 0 = empty slot
const MAX_ROUND = 18;

// Output binary format — 23 bytes per team (same layout as filterEngine.ts expects)
// Field names use _round suffix to match the external filter condition convention.
const BYTES_PER_TEAM = 23;
const FIELDS = [
  "wr1_round","wr2_round","wr3_round","wr4_round","wr5_round","wr6_round",
  "rb1_round","rb2_round","rb3_round","rb4_round","rb5_round","rb6_round",
  "qb1_round","qb2_round","qb3_round",
  "te1_round","te2_round","te3_round",
  "qb_total","rb_total","wr_total","te_total",
  "adv",
];

// ─── Season configs ─────────────────────────────────────────────────────────────

const BBM3_BASE = "https://storage.googleapis.com/underdog-inc/underblog/BBM_III_Dumps";
const BBM5_BASE = "https://storage.googleapis.com/underdog-inc/underblog/2025_Best_Ball_Mania_V";
const BBM4_BASE = "https://storage.googleapis.com/underdog-inc/underblog/BBM_IV_Rosters";

const SEASON_CONFIGS = {
  BBM2: {
    label: "BBM II (2021)", year: 2021,
    r1Urls: ["https://assets.underdogfantasy.com/underblog/BBM_II_Data_Dump_Regular_Season_01312022.csv"],
    colIdx: { teamId: 3, tnRound: 4, pos: 6, round: 11, advField: 14 },
    advMode: "field",
    r2Urls: null, r2TeamIdCol: null,
    outFile: "bbmFilterData_BBM2.json",
  },
  BBM3: {
    label: "BBM III (2022)", year: 2022,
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
    colIdx: { teamId: 4, tnRound: 6, pos: 8, round: 13, advField: null },
    advMode: "r2set",
    r2Urls: [
      `${BBM3_BASE}/BBM_III_Quarterfinals_Dump_Part_00_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Quarterfinals_Dump_Part_01_01302023.csv`,
      `${BBM3_BASE}/BBM_III_Quarterfinals_Dump_Part_02_01302023.csv`,
    ],
    r2TeamIdCol: 4,
    outFile: "bbmFilterData_BBM3.json",
  },
  BBM4: {
    label: "BBM IV (2023)", year: 2023,
    r1Urls: [`${BBM4_BASE}/best_ball_mania_iv_2023_r1_results_pick_by_pick.csv`],
    colIdx: null,  // uses generic column-name parsing
    advMode: "room",
    r2Urls: null, r2TeamIdCol: null,
    outFile: "bbmFilterData_BBM4.json",
  },
  BBM5: {
    label: "BBM V (2024)", year: 2024,
    r1Urls: [`${BBM5_BASE}/best_ball_mania_v_rd1.csv`],
    colIdx: { teamId: 9, tnRound: 11, pos: 14, round: 19, advField: null },
    advMode: "r2set",
    r2Urls: [`${BBM5_BASE}/best_ball_mania_v_rd2.csv`],
    r2TeamIdCol: 9,
    outFile: "bbmFilterData_BBM5.json",
  },
};

// Pre-allocated max team sizes (generous upper bounds)
const MAX_TEAMS = { BBM2: 200_000, BBM3: 500_000, BBM4: 720_000, BBM5: 720_000 };

// ─── Targeted column extractor (no array allocation — writes directly into output) ──

function extractTargeted(line, targets) {
  const out = new Array(targets.length).fill("");
  let col = 0, start = 0, ti = 0;
  const maxCol = targets[targets.length - 1];
  for (let i = 0; i <= line.length && ti < targets.length; i++) {
    if (i === line.length || line[i] === ",") {
      if (col === targets[ti]) { out[ti] = line.slice(start, i); ti++; }
      col++; start = i + 1;
      if (col > maxCol) break;
    }
  }
  return out;
}

// ─── Streaming helpers ──────────────────────────────────────────────────────────

function streamFast(url, colIdxCfg, onRow) {
  // Sort column indices so we extract them left-to-right in one pass
  const { teamId: cTeam, tnRound: cTnRound, pos: cPos, round: cRound, advField: cAdv } = colIdxCfg;
  const mapping = [];
  mapping.push({ idx: cTeam, name: "teamId" });
  if (cTnRound !== null && cTnRound !== undefined) mapping.push({ idx: cTnRound, name: "tnRound" });
  mapping.push({ idx: cPos, name: "pos" });
  mapping.push({ idx: cRound, name: "round" });
  if (cAdv !== null && cAdv !== undefined) mapping.push({ idx: cAdv, name: "advField" });
  mapping.sort((a, b) => a.idx - b.idx);
  const sortedIdxs = mapping.map(m => m.idx);
  const sortedNames = mapping.map(m => m.name);

  return new Promise((resolve, reject) => {
    let rows = 0, headerSeen = false, lastLog = Date.now();
    const name = path.basename(url);
    process.stdout.write(`  ⬇  ${name} `);
    const client = url.startsWith("https://") ? https : http;
    client.get(url, (res) => {
      if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
      const rl = createInterface({ input: res, crlfDelay: Infinity });
      rl.on("line", (line) => {
        if (!headerSeen) { headerSeen = true; return; }
        const vals = extractTargeted(line, sortedIdxs);
        const row = {};
        for (let i = 0; i < sortedNames.length; i++) row[sortedNames[i]] = vals[i];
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

function streamGeneric(url, onRow) {
  return new Promise((resolve, reject) => {
    let rows = 0, colMap = null, lastLog = Date.now();
    const name = path.basename(url);
    process.stdout.write(`  ⬇  ${name} `);
    const client = url.startsWith("https://") ? https : http;
    client.get(url, (res) => {
      if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
      const rl = createInterface({ input: res, crlfDelay: Infinity });
      rl.on("line", (line) => {
        if (!colMap) {
          colMap = {};
          line.split(",").forEach((c, i) => { colMap[c.trim()] = i; });
          return;
        }
        onRow(line, colMap);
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

function streamOneCol(url, colIndex, onValue) {
  return new Promise((resolve, reject) => {
    let rows = 0, headerSeen = false, lastLog = Date.now();
    const name = path.basename(url);
    process.stdout.write(`  ⬇  ${name} [id-only] `);
    const client = url.startsWith("https://") ? https : http;
    client.get(url, (res) => {
      if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
      const rl = createInterface({ input: res, crlfDelay: Infinity });
      rl.on("line", (line) => {
        if (!headerSeen) { headerSeen = true; return; }
        const val = extractTargeted(line, [colIndex])[0];
        if (val) onValue(val.trim());
        rows++;
        if (Date.now() - lastLog > 15000) {
          const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
          process.stdout.write(`\n    ${(rows / 1_000_000).toFixed(1)}M rows | heap ${mem}MB ... `);
          lastLog = Date.now();
        }
      });
      rl.on("close", () => { console.log(`✓ (${rows.toLocaleString()} rows)`); resolve(rows); });
      rl.on("error", reject);
      res.on("error", reject);
    }).on("error", reject);
  });
}

// ─── Memory-efficient team accumulator ─────────────────────────────────────────
// Instead of Map<string, {picks, adv, counts}>, use:
//   teamIndexMap: Map<string, uint32>  — teamId → flat array index
//   pickGridFlat: Uint8Array(MAX_TEAMS × 18) — pickGrid indexed by (teamIdx * 18 + round-1)
//   teamAdv:      Uint8Array(MAX_TEAMS) — 0/1 (for advField mode only)

function createTeamStore(maxTeams) {
  return {
    teamIndexMap: new Map(),   // string → uint32
    pickGridFlat: new Uint8Array(maxTeams * MAX_ROUND),  // [teamIdx * 18 + (round-1)] = posCode (0=empty)
    teamAdv: new Uint8Array(maxTeams),                   // only used for advField mode
    count: 0,
  };
}

function getOrCreate(store, teamId) {
  let idx = store.teamIndexMap.get(teamId);
  if (idx === undefined) {
    idx = store.count++;
    store.teamIndexMap.set(teamId, idx);
  }
  return idx;
}

function setPick(store, teamIdx, round, posCode) {
  if (round < 1 || round > MAX_ROUND) return;
  const slot = teamIdx * MAX_ROUND + (round - 1);
  if (store.pickGridFlat[slot] === 0) store.pickGridFlat[slot] = posCode;
}

// ─── Finalize: pickGrid → 23-byte compact records ──────────────────────────────

function finalizeStore(store, advancingSet, key, cfg) {
  const n = store.count;
  console.log(`  Finalizing ${n.toLocaleString()} teams...`);
  const buf = Buffer.alloc(n * BYTES_PER_TEAM);
  let advancingCount = 0;

  for (const [teamId, teamIdx] of store.teamIndexMap.entries()) {
    // Gather picks by position (sorted by round since we indexed by round)
    const wr = [], rb = [], qb = [], te = [];
    for (let r = 0; r < MAX_ROUND; r++) {
      const posCode = store.pickGridFlat[teamIdx * MAX_ROUND + r];
      if (posCode === 0) continue;
      const roundNum = r + 1;
      if (posCode === POS_CODE.WR) wr.push(roundNum);
      else if (posCode === POS_CODE.RB) rb.push(roundNum);
      else if (posCode === POS_CODE.QB) qb.push(roundNum);
      else if (posCode === POS_CODE.TE) te.push(roundNum);
    }

    // Determine advancement
    let adv = 0;
    if (advancingSet !== null) {
      adv = advancingSet.has(teamId) ? 1 : 0;
    } else {
      adv = store.teamAdv[teamIdx];
    }

    const offset = teamIdx * BYTES_PER_TEAM;
    // WR1–WR6 round fields
    buf[offset + 0]  = wr[0] || 0;
    buf[offset + 1]  = wr[1] || 0;
    buf[offset + 2]  = wr[2] || 0;
    buf[offset + 3]  = wr[3] || 0;
    buf[offset + 4]  = wr[4] || 0;
    buf[offset + 5]  = wr[5] || 0;
    // RB1–RB6 round fields
    buf[offset + 6]  = rb[0] || 0;
    buf[offset + 7]  = rb[1] || 0;
    buf[offset + 8]  = rb[2] || 0;
    buf[offset + 9]  = rb[3] || 0;
    buf[offset + 10] = rb[4] || 0;
    buf[offset + 11] = rb[5] || 0;
    // QB1–QB3 round fields
    buf[offset + 12] = qb[0] || 0;
    buf[offset + 13] = qb[1] || 0;
    buf[offset + 14] = qb[2] || 0;
    // TE1–TE3 round fields
    buf[offset + 15] = te[0] || 0;
    buf[offset + 16] = te[1] || 0;
    buf[offset + 17] = te[2] || 0;
    // Total counts per position
    buf[offset + 18] = Math.min(qb.length, 63);
    buf[offset + 19] = Math.min(rb.length, 63);
    buf[offset + 20] = Math.min(wr.length, 63);
    buf[offset + 21] = Math.min(te.length, 63);
    // Advancement flag
    buf[offset + 22] = adv;

    if (adv) advancingCount++;
  }

  store.teamIndexMap.clear();
  if (advancingSet) advancingSet.clear();

  const ar = n > 0 ? (advancingCount / n * 100).toFixed(2) : "0.00";
  console.log(`  → ${n.toLocaleString()} teams | ${advancingCount.toLocaleString()} advancing | ${ar}% AR`);

  return {
    season: key, label: cfg.label, year: cfg.year,
    count: n, advancingCount, advanceRate: parseFloat(ar),
    fields: FIELDS, bytesPerTeam: BYTES_PER_TEAM,
    data: buf.toString("base64"),
  };
}

// ─── Season processors ──────────────────────────────────────────────────────────

async function processSeasonFieldAdv(cfg, key) {
  const { colIdx, r1Urls } = cfg;
  const store = createTeamStore(MAX_TEAMS[key] ?? 720_000);

  for (const url of r1Urls) {
    await streamFast(url, colIdx, (row) => {
      const { teamId, tnRound, pos, round, advField } = row;
      if (!teamId || !POS_CODE[pos]) return;
      if (tnRound && tnRound !== "1") return;
      const roundNum = parseInt(round);
      if (isNaN(roundNum)) return;
      const idx = getOrCreate(store, teamId.trim());
      setPick(store, idx, roundNum, POS_CODE[pos.trim()]);
      if (advField && advField !== "0" && advField !== "" && advField !== "false" && advField !== "False") {
        store.teamAdv[idx] = 1;
      }
    });
  }
  return finalizeStore(store, null, key, cfg);
}

async function processSeasonR2Set(cfg, key) {
  // Build advancing set first (much smaller than the R1 file)
  const advancingSet = new Set();
  console.log(`\n  Building advancing set from R2...`);
  for (const url of cfg.r2Urls) {
    await streamOneCol(url, cfg.r2TeamIdCol, (id) => advancingSet.add(id));
  }
  console.log(`  → ${advancingSet.size.toLocaleString()} advancing teams`);

  const { colIdx, r1Urls } = cfg;
  const store = createTeamStore(MAX_TEAMS[key] ?? 720_000);

  for (const url of r1Urls) {
    await streamFast(url, colIdx, (row) => {
      const { teamId, tnRound, pos, round } = row;
      if (!teamId || !POS_CODE[pos]) return;
      if (tnRound && tnRound !== "1") return;
      const roundNum = parseInt(round);
      if (isNaN(roundNum)) return;
      const idx = getOrCreate(store, teamId.trim());
      setPick(store, idx, roundNum, POS_CODE[pos.trim()]);
    });
  }
  return finalizeStore(store, advancingSet, key, cfg);
}

async function processSeasonRoom(cfg, key) {
  // BBM4: no pre-existing advance flag — determine top 2 per room by rosterPoints
  const maxTeams = MAX_TEAMS[key] ?? 720_000;
  const store = createTeamStore(maxTeams);

  // Additional arrays for room-based advancement
  const draftIndexMap = new Map(); // draftId string → uint32
  const teamDraftIdx  = new Uint32Array(maxTeams);
  const teamRosterPts = new Float32Array(maxTeams);
  let draftCount = 0;

  for (const url of cfg.r1Urls) {
    await streamGeneric(url, (line, colMap) => {
      const cols = line.split(",");
      const teamId   = cols[colMap["tournament_entry_id"]]?.trim();
      const draftId  = cols[colMap["draft_id"]]?.trim();
      const posStr   = cols[colMap["position_name"]]?.trim();
      const roundNum = parseInt(cols[colMap["team_pick_number"]]?.trim());
      const rPts     = parseFloat(cols[colMap["roster_points"]]?.trim());

      if (!teamId || !POS_CODE[posStr]) return;
      if (isNaN(roundNum)) return;

      const idx = getOrCreate(store, teamId);
      setPick(store, idx, roundNum, POS_CODE[posStr]);

      // Assign draftId index
      if (!store.teamIndexMap.has(teamId) || teamDraftIdx[idx] === 0) {
        if (draftId && !draftIndexMap.has(draftId)) {
          draftIndexMap.set(draftId, ++draftCount);
        }
        if (draftId) teamDraftIdx[idx] = draftIndexMap.get(draftId) || 0;
      }

      // Track highest rosterPoints seen for this team
      if (!isNaN(rPts) && rPts > teamRosterPts[idx]) teamRosterPts[idx] = rPts;
    });
  }

  const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
  console.log(`  Accumulated ${store.count.toLocaleString()} teams | ${draftCount.toLocaleString()} rooms | heap ${mem}MB`);

  // Group teams by draft room
  const roomTeams = new Map(); // draftIndex → [teamIdx]
  for (const [, teamIdx] of store.teamIndexMap.entries()) {
    const di = teamDraftIdx[teamIdx];
    if (!roomTeams.has(di)) roomTeams.set(di, []);
    roomTeams.get(di).push(teamIdx);
  }
  draftIndexMap.clear();

  // Build advancing set: top 2 per room by rosterPoints
  const advancingIdxSet = new Set();
  for (const [, room] of roomTeams.entries()) {
    if (room.length < 8) continue;
    room.sort((a, b) => teamRosterPts[b] - teamRosterPts[a]);
    advancingIdxSet.add(room[0]);
    if (room.length >= 2) advancingIdxSet.add(room[1]);
  }
  roomTeams.clear();

  // Set adv flags in store.teamAdv
  for (const ti of advancingIdxSet) store.teamAdv[ti] = 1;
  advancingIdxSet.clear();

  // For BBM4 we use the in-store teamAdv (no external advancingSet)
  return finalizeStore(store, null, key, cfg);
}

// ─── CLI args ───────────────────────────────────────────────────────────────────

const args = process.argv.slice(2).filter(a => !a.startsWith("--"));
const dryRun = process.argv.includes("--dry-run");
const seasonsToProcess = args.length > 0 ? args : Object.keys(SEASON_CONFIGS);
console.log(`Filter data processor — seasons: ${seasonsToProcess.join(", ")}${dryRun ? " (dry-run)" : ""}`);

// ─── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  const start = Date.now();

  for (const key of seasonsToProcess) {
    if (!SEASON_CONFIGS[key]) { console.warn(`Unknown season: ${key}`); continue; }
    const cfg = SEASON_CONFIGS[key];

    console.log(`\n${"=".repeat(60)}`);
    console.log(`Processing ${cfg.label} [${key}]...`);
    const t0 = Date.now();

    let result;
    try {
      if (cfg.advMode === "field")  result = await processSeasonFieldAdv(cfg, key);
      else if (cfg.advMode === "r2set") result = await processSeasonR2Set(cfg, key);
      else if (cfg.advMode === "room")  result = await processSeasonRoom(cfg, key);
      else throw new Error(`Unknown advMode: ${cfg.advMode}`);
    } catch (err) {
      console.error(`  ✗ Failed: ${err.message}\n${err.stack}`);
      continue;
    }

    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    const binKB = Math.round(Buffer.byteLength(result.data) / 1024 / 1.35);
    console.log(`  ✓ ${elapsed}s | ~${binKB}KB binary`);

    if (!dryRun) {
      const outPath = path.join(OUT_DIR, cfg.outFile);
      const json = JSON.stringify({
        season: result.season, label: result.label, year: result.year,
        count: result.count, advancingCount: result.advancingCount,
        advanceRate: result.advanceRate,
        fields: result.fields, bytesPerTeam: result.bytesPerTeam,
        data: result.data,
      });
      await writeFile(outPath, json, "utf-8");
      const mb = (json.length / 1024 / 1024).toFixed(1);
      console.log(`  ✓ Written: ${outPath} (${mb}MB)`);
    } else {
      console.log(`  (dry-run: skip write)`);
    }
  }

  const totalSec = ((Date.now() - start) / 1000).toFixed(0);
  console.log(`\nAll done in ${totalSec}s`);
}

main().catch(err => { console.error(err); process.exit(1); });
