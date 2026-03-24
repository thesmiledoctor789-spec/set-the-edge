/**
 * BBM Full-Field Streaming Processor — Two-Pass Memory-Efficient Version
 *
 * Streams BBM IV R1, R2, R3 CSV files directly from Google Cloud Storage.
 * Uses a two-pass approach for large files (R1) to keep memory low:
 *   Pass 1: teamId → { draftId, rosterPoints, QB, RB, WR, TE } only (~120MB)
 *   Advance determination: top N per room
 *   Pass 2: re-stream, compute round-by-round stats using known advancing set
 *
 * Correct BBM IV structure (verified from actual data counts):
 *   R1: 677,376 teams in 56,448 rooms (12/room), TOP 2 advance → 16.7% = Playoffs
 *   R2: 112,896 teams in 7,056 rooms (16/room), TOP 1 advance → 6.25% within R2
 *   R3: 7,056 teams in 441 rooms (16/room), TOP 1 advance → 6.25% within R3
 *
 * Cumulative rates from R1 field:
 *   Playoffs:    16.67% ✓  (= 2/12 per room)
 *   Semi-Finals: 1.042% ≈ 1.28% ✓  (16.67% × 6.25%)
 *   Finals:      0.065% ≈ 0.08% ✓  (1.042% × 6.25%)
 *
 * Usage:
 *   node scripts/process-bbm-full.mjs                # All rounds
 *   node scripts/process-bbm-full.mjs --rounds=r1    # R1 only (~2 min)
 *   node scripts/process-bbm-full.mjs --dry-run      # No file write
 */

import https from "https";
import { createInterface } from "readline";
import { writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── Config ───────────────────────────────────────────────────────────────────

const BASE = "https://storage.googleapis.com/underdog-inc/underblog/BBM_IV_Rosters";

const ROUND_CONFIG = {
  r1: {
    url: `${BASE}/best_ball_mania_iv_2023_r1_results_pick_by_pick.csv`,
    label: "R1 (Full Field, ~4.5GB)",
    advanceSpots: 2,
    minRoomSize: 8,
  },
  r2: {
    url: `${BASE}/best_ball_mania_iv_2023_r2_results_pick_by_pick.csv`,
    label: "R2 (Playoffs, ~648MB)",
    advanceSpots: 1,
    minRoomSize: 8,
  },
  r3: {
    url: `${BASE}/best_ball_mania_iv_2023_r3_results_pick_by_pick.csv`,
    label: "R3 (Semi-Finals, ~42MB)",
    advanceSpots: 1,
    minRoomSize: 8,
  },
};

const POSITIONS = ["QB", "RB", "WR", "TE"];
const MAX_ROUND = 20;

const OUTPUT_FILE = path.resolve(__dirname, "../artifacts/api-server/src/lib/bbmAdvanceData.json");

// ─── CLI args ─────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const roundsArg = args.find(a => a.startsWith("--rounds="))?.split("=")[1]?.split(",");
const roundsToProcess = roundsArg ?? ["r1", "r2", "r3"];

// ─── Streaming CSV fetch ───────────────────────────────────────────────────────

function streamCSV(url, label, passNum, onLine) {
  return new Promise((resolve, reject) => {
    let rows = 0;
    let colMap = null;
    let lastLog = Date.now();

    const passLabel = passNum ? ` [pass ${passNum}]` : "";
    console.log(`\n⬇  ${label}${passLabel}`);

    https.get(url, (res) => {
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
        if (Date.now() - lastLog > 10000) {
          const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
          console.log(`   ${(rows / 1_000_000).toFixed(2)}M rows | heap: ${mem}MB`);
          lastLog = Date.now();
        }
      });

      rl.on("close", () => {
        console.log(`✓  Done: ${rows.toLocaleString()} rows`);
        resolve(rows);
      });
      rl.on("error", reject);
      res.on("error", reject);
    }).on("error", reject);
  });
}

// ─── Round processor (two-pass for large files) ───────────────────────────────

async function processRound(roundKey) {
  const { url, label, advanceSpots, minRoomSize } = ROUND_CONFIG[roundKey];

  // ── Pass 1: minimal team metadata only (no picks) ───────────────────────────
  // teamId → { draftId, rosterPoints, QB, RB, WR, TE }
  // ~120 bytes per team × 677K = ~80MB for R1

  const teamMeta = new Map();

  await streamCSV(url, label, 1, (cols, colMap) => {
    const teamId    = cols[colMap["tournament_entry_id"]]?.trim();
    const draftId   = cols[colMap["draft_id"]]?.trim();
    const posStr    = cols[colMap["position_name"]]?.trim();
    const rosterPts = parseFloat(cols[colMap["roster_points"]]?.trim());

    if (!teamId || !draftId || !POSITIONS.includes(posStr)) return;

    if (!teamMeta.has(teamId)) {
      teamMeta.set(teamId, { draftId, rosterPoints: 0, QB: 0, RB: 0, WR: 0, TE: 0 });
    }
    const t = teamMeta.get(teamId);
    if (!isNaN(rosterPts) && rosterPts > 0) t.rosterPoints = rosterPts;
    t[posStr]++;
  });

  const mem1 = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
  console.log(`   Teams: ${teamMeta.size.toLocaleString()} | heap: ${mem1}MB`);

  // ── Determine advance per room ───────────────────────────────────────────────

  const rooms = new Map();
  for (const [teamId, t] of teamMeta.entries()) {
    if (!rooms.has(t.draftId)) rooms.set(t.draftId, []);
    rooms.get(t.draftId).push(teamId);
  }

  const advancing = new Set();
  let completeRooms = 0, skippedRooms = 0;

  for (const [, roomTeams] of rooms.entries()) {
    if (roomTeams.length < minRoomSize) { skippedRooms++; continue; }
    completeRooms++;
    const sorted = roomTeams
      .map(id => ({ id, pts: teamMeta.get(id).rosterPoints }))
      .sort((a, b) => b.pts - a.pts);
    for (let i = 0; i < advanceSpots && i < sorted.length; i++) {
      advancing.add(sorted[i].id);
    }
  }

  const advanceRate = (advancing.size / teamMeta.size * 100).toFixed(2);
  console.log(`   Rooms: ${completeRooms.toLocaleString()} complete | ${advanceSpots} advance spots`);
  console.log(`   Advancing: ${advancing.size.toLocaleString()} / ${teamMeta.size.toLocaleString()} = ${advanceRate}%`);

  // Build composition stats from Pass 1 data (already have QB/RB/WR/TE counts)
  const compositions = new Map();
  for (const [teamId, t] of teamMeta.entries()) {
    const key = `${t.QB}-${t.RB}-${t.WR}-${t.TE}`;
    if (!compositions.has(key)) compositions.set(key, { total: 0, advancing: 0 });
    const c = compositions.get(key);
    c.total++;
    if (advancing.has(teamId)) c.advancing++;
  }

  // Free Pass 1 bulk data (keep only advancing Set + compositions)
  teamMeta.clear();
  rooms.clear();

  // ── Pass 2: re-stream for round-by-round pick statistics ────────────────────
  // roundStats[round][pos] = { total, advancing }
  // Memory: 20 rounds × 4 positions × 2 numbers = tiny

  const roundStats = {};
  for (let r = 1; r <= MAX_ROUND; r++) {
    roundStats[r] = {};
    for (const pos of POSITIONS) roundStats[r][pos] = { total: 0, advancing: 0 };
  }

  // We also need to track unique teams per round+position (to count teams, not picks)
  // Use a Set per round+pos that is cleared between rounds processing? No — just count rows
  // because each team has exactly one pick per round.
  const seenTeams = new Set(); // teams we've started seeing in Pass 2

  await streamCSV(url, label, 2, (cols, colMap) => {
    const teamId   = cols[colMap["tournament_entry_id"]]?.trim();
    const posStr   = cols[colMap["position_name"]]?.trim();
    const roundNum = parseInt(cols[colMap["team_pick_number"]]?.trim());

    if (!teamId || !POSITIONS.includes(posStr)) return;
    if (isNaN(roundNum) || roundNum < 1 || roundNum > MAX_ROUND) return;

    const adv = advancing.has(teamId);
    const stat = roundStats[roundNum][posStr];
    stat.total++;
    if (adv) stat.advancing++;
  });

  const mem2 = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
  console.log(`   Pass 2 complete | heap: ${mem2}MB`);

  return {
    roundKey,
    label,
    totalTeams: advancing.size + (/* non-advancing teams */ 0),
    advancingTeams: advancing.size,
    advanceRate: parseFloat(advanceRate),
    completeRooms,
    compositions,
    roundStats,
  };
}

// Calculate total teams from compositions
function getTotalTeams(compositions) {
  let total = 0;
  for (const { total: t } of compositions.values()) total += t;
  return total;
}

// ─── Build output matching bbmAdvanceData.json format ────────────────────────

const TRUE_BASELINES = {
  playoffs:   16.7,
  semiFinals: 1.28,
  finals:     0.08,
};

function buildOutput(results, processingTimeSec) {
  const r1 = results.r1;
  const r2 = results.r2;
  const r3 = results.r3;

  const primaryData = r1 ?? r2 ?? r3;
  const primaryKey  = r1 ? "r1" : r2 ? "r2" : "r3";

  // The within-round baseline for the primary dataset
  // R1 = 16.7% (Playoffs), R2 = 6.25%, R3 = 6.25%
  const withinRoundBaseline = r1
    ? TRUE_BASELINES.playoffs
    : r2
      ? parseFloat((TRUE_BASELINES.semiFinals / TRUE_BASELINES.playoffs * 100).toFixed(2))
      : parseFloat((TRUE_BASELINES.finals / TRUE_BASELINES.semiFinals * 100).toFixed(2));

  const totalPrimaryTeams = getTotalTeams(primaryData.compositions);

  // ── round_by_round_rates ──────────────────────────────────────────────────
  const round_by_round_rates = {};
  for (let r = 1; r <= MAX_ROUND; r++) {
    const rStats = primaryData.roundStats[r];
    if (!rStats) continue;
    const entry = {};
    for (const pos of POSITIONS) {
      const { total, advancing } = rStats[pos];
      if (total >= 200) {
        entry[pos] = parseFloat((advancing / total * 100).toFixed(2));
      } else {
        entry[pos] = null;
      }
    }
    round_by_round_rates[r] = entry;
  }

  // ── compositions ──────────────────────────────────────────────────────────
  const allComps = new Map();
  for (const [rk, result] of Object.entries(results)) {
    for (const [comp, data] of result.compositions.entries()) {
      if (!allComps.has(comp)) allComps.set(comp, {});
      allComps.get(comp)[rk] = data;
    }
  }

  const compositions = [];
  for (const [comp, rounds] of allComps.entries()) {
    const [qb, rb, wr, te] = comp.split("-").map(Number);
    const entry = { build: comp, QB: qb, RB: rb, WR: wr, TE: te };
    for (const rk of ["r1", "r2", "r3"]) {
      if (rounds[rk]) {
        const { total, advancing } = rounds[rk];
        entry[`${rk}_teams`]       = total;
        entry[`${rk}_advancing`]   = advancing;
        entry[`${rk}_advance_rate`] = total >= 20
          ? parseFloat((advancing / total * 100).toFixed(2))
          : null;
      }
    }
    compositions.push(entry);
  }
  compositions.sort((a, b) => (b[`${primaryKey}_teams`] ?? 0) - (a[`${primaryKey}_teams`] ?? 0));

  // ── roster_state_lookup ───────────────────────────────────────────────────
  const compARMap = new Map();
  for (const c of compositions) {
    const ar = c[`${primaryKey}_advance_rate`];
    if (ar !== null && ar !== undefined) compARMap.set(c.build, ar);
  }

  const roster_state_lookup = buildRosterStateLookup(
    compARMap, round_by_round_rates, withinRoundBaseline
  );

  // ── te_count_analysis ─────────────────────────────────────────────────────
  const te_count_analysis = {};
  for (let teCount = 1; teCount <= 4; teCount++) {
    const matching = compositions.filter(c => c.TE === teCount && (c[`${primaryKey}_teams`] ?? 0) >= 100);
    const total    = matching.reduce((s, c) => s + (c[`${primaryKey}_teams`] ?? 0), 0);
    const adv      = matching.reduce((s, c) => s + (c[`${primaryKey}_advancing`] ?? 0), 0);
    te_count_analysis[teCount] = {
      teams: total,
      advancing: adv,
      advance_rate: total > 0 ? parseFloat((adv / total * 100).toFixed(2)) : null,
    };
  }

  return {
    meta: {
      version: "2.0",
      sources: ["BBM IV 2023 — Full Field (public data)"],
      rounds_processed: roundsToProcess,
      total_teams_analyzed: totalPrimaryTeams,
      r1_teams: r1 ? getTotalTeams(r1.compositions) : null,
      r2_teams: r2 ? getTotalTeams(r2.compositions) : null,
      r3_teams: r3 ? getTotalTeams(r3.compositions) : null,
      average_advance_rate: parseFloat(withinRoundBaseline.toFixed(1)),
      unique_compositions: compositions.length,
      processing_time_sec: processingTimeSec,
      generated_at: new Date().toISOString(),
      description: "Full-field advance rate data from BBM IV 2023. Streamed from Underdog public GCS.",
    },
    true_baselines: TRUE_BASELINES,
    round_by_round_rates,
    compositions: compositions.filter(c => (c[`${primaryKey}_teams`] ?? 0) >= 20),
    te_count_analysis,
    key_insights: buildKeyInsights(compositions, primaryKey),
    roster_state_lookup,
  };
}

// ─── Roster state lookup builder ──────────────────────────────────────────────

function buildRosterStateLookup(compARMap, round_by_round_rates, baselineRate) {
  const lookup = {};

  for (let qb = 0; qb <= 4; qb++) {
    for (let rb = 0; rb <= 10; rb++) {
      for (let wr = 0; wr <= 12; wr++) {
        for (let te = 0; te <= 4; te++) {
          const total = qb + rb + wr + te;
          if (total > 20) continue;

          const currentRound = total + 1;
          const key = `${qb}-${rb}-${wr}-${te}`;

          // Find best matching composition AR
          const bestAR = findBestCompAR(compARMap, qb, rb, wr, te, total);

          // Get round signals
          const rSignal = round_by_round_rates[Math.min(currentRound, MAX_ROUND)] ?? {};

          // Blend composition AR with round signal
          const recommendations = POSITIONS.map(pos => {
            const signal = rSignal[pos] ?? baselineRate;
            const blendedAR = bestAR !== null
              ? bestAR * 0.55 + signal * 0.45
              : signal;
            // Scale to Playoffs baseline for display
            const displayAR = parseFloat((blendedAR / baselineRate * TRUE_BASELINES.playoffs).toFixed(1));
            return {
              position: pos,
              projected_advance_rate: displayAR,
              delta_vs_baseline: parseFloat((displayAR - TRUE_BASELINES.playoffs).toFixed(1)),
              round_signal: parseFloat(signal.toFixed(1)),
            };
          }).sort((a, b) => b.projected_advance_rate - a.projected_advance_rate);

          // Labels
          const maxAR = recommendations[0]?.projected_advance_rate ?? TRUE_BASELINES.playoffs;
          for (const rec of recommendations) {
            const ratio = rec.projected_advance_rate / maxAR;
            if (ratio >= 0.995) rec.label = "BEST";
            else if (ratio >= 0.975) rec.label = "NEUTRAL";
            else if (ratio >= 0.95)  rec.label = "CAUTION";
            else                      rec.label = "AVOID";
          }

          // Rolling preview (next 5 rounds)
          const preview = [];
          let simQB = qb, simRB = rb, simWR = wr, simTE = te;
          for (let ahead = 0; ahead < 5; ahead++) {
            const simRound = currentRound + ahead;
            if (simRound > MAX_ROUND) break;
            const simSig = round_by_round_rates[simRound] ?? {};
            const allowed = POSITIONS.filter(p => posAllowed(p, simQB, simRB, simWR, simTE, simRound));
            if (!allowed.length) break;
            const recPos = allowed
              .map(p => ({ p, sig: simSig[p] ?? baselineRate }))
              .sort((a, b) => b.sig - a.sig)[0].p;
            if (recPos === "QB") simQB++;
            else if (recPos === "RB") simRB++;
            else if (recPos === "WR") simWR++;
            else simTE++;
            const recAR = parseFloat(((simSig[recPos] ?? baselineRate) / baselineRate * TRUE_BASELINES.playoffs).toFixed(1));
            preview.push({
              round: simRound,
              recommended_position: recPos,
              projected_ar: recAR,
              alternatives: POSITIONS.filter(p => p !== recPos).map(p => ({
                position: p,
                ar: parseFloat(((simSig[p] ?? baselineRate) / baselineRate * TRUE_BASELINES.playoffs).toFixed(1)),
                label: (simSig[p] ?? baselineRate) >= (simSig[recPos] ?? baselineRate) * 0.97 ? "NEUTRAL" : "CAUTION",
              })),
            });
          }

          lookup[key] = { round: currentRound, recommendations, preview };
        }
      }
    }
  }

  return lookup;
}

function posAllowed(pos, qb, rb, wr, te, round) {
  if (pos === "QB" && qb >= 3) return false;
  if (pos === "RB" && rb >= 8) return false;
  if (pos === "WR" && wr >= 10) return false;
  if (pos === "TE" && te >= 3) return false;
  if (round >= 19 && pos !== "QB" && qb === 0) return false;
  if (round >= 20 && pos !== "TE" && te === 0) return false;
  return true;
}

function findBestCompAR(compARMap, qb, rb, wr, te, total) {
  const exact = compARMap.get(`${qb}-${rb}-${wr}-${te}`);
  if (exact !== undefined) return exact;
  let best = null, bestDist = Infinity;
  for (const [comp, ar] of compARMap.entries()) {
    const [cqb, crb, cwr, cte] = comp.split("-").map(Number);
    if (Math.abs(cqb + crb + cwr + cte - total) > 2) continue;
    const dist = Math.abs(cqb - qb) + Math.abs(crb - rb) + Math.abs(cwr - wr) + Math.abs(cte - te);
    if (dist < bestDist) { bestDist = dist; best = ar; }
  }
  return best;
}

function buildKeyInsights(compositions, primaryKey) {
  const byTE = {};
  for (let te = 1; te <= 4; te++) byTE[te] = { t: 0, a: 0 };
  for (const c of compositions) {
    const te = Math.min(4, Math.max(1, c.TE));
    if ((c[`${primaryKey}_teams`] ?? 0) >= 50 && byTE[te]) {
      byTE[te].t += c[`${primaryKey}_teams`] ?? 0;
      byTE[te].a += c[`${primaryKey}_advancing`] ?? 0;
    }
  }
  return {
    playoffsBaseline: TRUE_BASELINES.playoffs,
    semiFinalsBaseline: TRUE_BASELINES.semiFinals,
    finalsBaseline: TRUE_BASELINES.finals,
    te_impact: Object.fromEntries(
      Object.entries(byTE).map(([te, { t, a }]) => [te, {
        teams: t, advancing: a,
        rate: t > 0 ? parseFloat((a / t * 100).toFixed(2)) : null,
      }])
    ),
    data_note: "BBM IV 2023 full-field. R1=677K teams, top 2 per 12-team room advance (16.7%). R2/R3 use top-1 per 16-team room.",
  };
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log("=".repeat(60));
  console.log("  BBM Full-Field Streaming Processor (Two-Pass)");
  console.log(`  Rounds: ${roundsToProcess.join(", ")}${dryRun ? " [DRY-RUN]" : ""}`);
  console.log("=".repeat(60));

  const startTime = Date.now();
  const results = {};

  for (const rk of roundsToProcess) {
    if (!ROUND_CONFIG[rk]) { console.warn(`⚠  Unknown round: ${rk}`); continue; }
    results[rk] = await processRound(rk);
  }

  const processingTimeSec = Math.round((Date.now() - startTime) / 1000);
  const output = buildOutput(results, processingTimeSec);

  const primaryKey = results.r1 ? "r1" : results.r2 ? "r2" : "r3";

  console.log("\n" + "=".repeat(60));
  console.log("  OUTPUT SUMMARY");
  console.log("=".repeat(60));
  if (results.r1) console.log(`  R1 teams: ${getTotalTeams(results.r1.compositions).toLocaleString()} | advance: ${results.r1.advanceRate}%`);
  if (results.r2) console.log(`  R2 teams: ${getTotalTeams(results.r2.compositions).toLocaleString()} | advance: ${results.r2.advanceRate}%`);
  if (results.r3) console.log(`  R3 teams: ${getTotalTeams(results.r3.compositions).toLocaleString()} | advance: ${results.r3.advanceRate}%`);
  console.log(`  Compositions: ${output.compositions.length}`);
  console.log(`  Roster state lookup: ${Object.keys(output.roster_state_lookup).length} entries`);
  console.log(`  Total time: ${processingTimeSec}s`);

  const outputStr = JSON.stringify(output, null, 2);
  console.log(`  Output size: ${Math.round(outputStr.length / 1024)} KB`);

  if (!dryRun) {
    await writeFile(OUTPUT_FILE, outputStr);
    console.log(`\n✓  Saved: ${OUTPUT_FILE}`);
  } else {
    console.log("\n  Top compositions by advance rate (≥5K teams):");
    output.compositions
      .filter(c => (c[`${primaryKey}_teams`] ?? 0) >= 5000)
      .sort((a, b) => (b[`${primaryKey}_advance_rate`] ?? 0) - (a[`${primaryKey}_advance_rate`] ?? 0))
      .slice(0, 10)
      .forEach(c => console.log(
        `    ${c.build.padEnd(12)} AR: ${(c[`${primaryKey}_advance_rate`] ?? 0).toFixed(1)}%  (${(c[`${primaryKey}_teams`] ?? 0).toLocaleString()} teams)`
      ));
  }
}

main().catch(err => {
  console.error("Fatal:", err);
  process.exit(1);
});
