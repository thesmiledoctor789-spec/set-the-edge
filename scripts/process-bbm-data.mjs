/**
 * Downloads and processes BBM IV R1 pick-by-pick data to compute
 * advance rates by position and draft timing.
 * 
 * Streams data to avoid loading 4.8GB into memory.
 * Processes ~200MB sample which gives ~30,000+ teams.
 */

import https from "https";
import { createWriteStream, existsSync, mkdirSync } from "fs";
import { readFile, writeFile } from "fs/promises";
import { createInterface } from "readline";
import { createReadStream } from "fs";

const BBM_IV_R1_URL = "https://storage.googleapis.com/underdog-inc/underblog/BBM_IV_Rosters/best_ball_mania_iv_2023_r1_results_pick_by_pick.csv";
const SAMPLE_BYTES = 200 * 1024 * 1024; // 200MB sample
const SAMPLE_FILE = "/tmp/bbm_iv_r1_sample.csv";
const OUTPUT_FILE = "/home/runner/workspace/artifacts/api-server/src/lib/bbmRealData.json";

function downloadSample(url, dest, maxBytes) {
  return new Promise((resolve, reject) => {
    if (existsSync(dest)) {
      console.log(`Sample already exists at ${dest}, using cache.`);
      resolve();
      return;
    }

    console.log(`Downloading first ${maxBytes / 1024 / 1024}MB from ${url}...`);
    const file = createWriteStream(dest);
    let downloaded = 0;

    const request = https.get(url, (res) => {
      res.on("data", (chunk) => {
        downloaded += chunk.length;
        file.write(chunk);
        if (downloaded >= maxBytes) {
          res.destroy();
          file.end();
        }
      });
      res.on("end", () => {
        if (!file.closed) file.end();
      });
      res.on("error", reject);
    });

    request.on("error", reject);
    file.on("close", () => {
      console.log(`Downloaded ${(downloaded / 1024 / 1024).toFixed(1)}MB`);
      resolve();
    });
    file.on("error", reject);
  });
}

async function processSample(filePath) {
  // team_id -> { picks: [{round, position}], madePlayoffs: bool }
  const teams = new Map();
  let headerParsed = false;
  let colMap = {};
  let rowCount = 0;
  let skipped = 0;

  const rl = createInterface({
    input: createReadStream(filePath),
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    if (!headerParsed) {
      const cols = line.split(",");
      cols.forEach((col, i) => { colMap[col.trim()] = i; });
      headerParsed = true;
      console.log("Columns found:", Object.keys(colMap).join(", "));
      continue;
    }

    rowCount++;
    const cols = line.split(",");
    if (cols.length < 20) { skipped++; continue; }

    const teamId = cols[colMap["tournament_entry_id"]]?.trim();
    const position = cols[colMap["position_name"]]?.trim();
    const draftRound = parseInt(cols[colMap["team_pick_number"]]?.trim());
    const madePlayoffs = cols[colMap["made_playoffs"]]?.trim() === "1";
    const draftPosition = parseInt(cols[colMap["pick_order"]]?.trim());

    if (!teamId || !position || isNaN(draftRound)) { skipped++; continue; }

    if (!teams.has(teamId)) {
      teams.set(teamId, { picks: [], madePlayoffs: false, draftPosition });
    }

    const team = teams.get(teamId);
    if (madePlayoffs) team.madePlayoffs = true;
    if (["QB", "RB", "WR", "TE"].includes(position)) {
      team.picks.push({ round: draftRound, position });
    }
  }

  console.log(`\nProcessed ${rowCount} rows, skipped ${skipped}`);
  console.log(`Found ${teams.size} unique teams`);

  const advancingTeams = [...teams.values()].filter(t => t.madePlayoffs).length;
  console.log(`Advancing teams: ${advancingTeams} (${(advancingTeams / teams.size * 100).toFixed(1)}%)`);

  return teams;
}

function computeTimingStats(teams) {
  const positions = ["QB", "RB", "WR", "TE"];
  const maxRound = 18;

  // For each pick slot (1-18), for each position taken there,
  // what is the advance rate?
  // Also compute cumulative: by round N, how many of each position?

  // roundPositionStats[round][pos] = { teams: 0, advancing: 0 }
  const roundPositionStats = {};
  for (let r = 1; r <= maxRound; r++) {
    roundPositionStats[r] = {};
    for (const pos of positions) {
      roundPositionStats[r][pos] = { teams: 0, advancing: 0 };
    }
  }

  // Also: cumulative position counts by team up to each round
  // compositionAdvanceRates[QB_RB_WR_TE] = { teams: 0, advancing: 0 }
  const compositionStats = new Map();

  let validTeams = 0;
  for (const team of teams.values()) {
    if (team.picks.length < 15) continue; // incomplete data, skip
    validTeams++;

    // Sort picks by round
    const sortedPicks = [...team.picks].sort((a, b) => a.round - b.round);

    // Round-by-round position
    for (const pick of sortedPicks) {
      if (pick.round < 1 || pick.round > maxRound) continue;
      const stat = roundPositionStats[pick.round][pick.position];
      if (stat) {
        stat.teams++;
        if (team.madePlayoffs) stat.advancing++;
      }
    }

    // Final composition
    const counts = { QB: 0, RB: 0, WR: 0, TE: 0 };
    for (const pick of sortedPicks) {
      if (pick.position in counts) counts[pick.position]++;
    }
    const key = `${counts.QB}_${counts.RB}_${counts.WR}_${counts.TE}`;
    if (!compositionStats.has(key)) {
      compositionStats.set(key, { QB: counts.QB, RB: counts.RB, WR: counts.WR, TE: counts.TE, teams: 0, advancing: 0 });
    }
    const comp = compositionStats.get(key);
    comp.teams++;
    if (team.madePlayoffs) comp.advancing++;
  }

  console.log(`\nValid teams used for analysis: ${validTeams}`);

  // Build round-position advance rates
  const roundPositionRates = {};
  for (let r = 1; r <= maxRound; r++) {
    roundPositionRates[r] = {};
    for (const pos of positions) {
      const s = roundPositionStats[r][pos];
      roundPositionRates[r][pos] = {
        teams: s.teams,
        advancing: s.advancing,
        rate: s.teams > 50 ? Math.round((s.advancing / s.teams) * 1000) / 10 : null,
      };
    }
  }

  // Build composition advance rates
  const compositionRates = [];
  for (const [key, data] of compositionStats.entries()) {
    if (data.teams >= 20) {
      compositionRates.push({
        QB: data.QB,
        RB: data.RB,
        WR: data.WR,
        TE: data.TE,
        teams: data.teams,
        advancing: data.advancing,
        advanceRate: Math.round((data.advancing / data.teams) * 1000) / 10,
      });
    }
  }
  compositionRates.sort((a, b) => b.teams - a.teams);

  // Build cumulative early-round position patterns
  // Pattern: what position did teams take in rounds 1-N, broken down
  // e.g., "WR first" vs "RB first" vs "QB first" in round 1
  const earlyRoundPatterns = {};
  for (let firstN = 1; firstN <= 6; firstN++) {
    const patternStats = new Map();

    for (const team of teams.values()) {
      if (team.picks.length < 15) continue;
      const sortedPicks = [...team.picks]
        .filter(p => p.round <= firstN)
        .sort((a, b) => a.round - b.round);

      const pattern = sortedPicks.map(p => p.position).join("-");
      if (!patternStats.has(pattern)) {
        patternStats.set(pattern, { pattern, teams: 0, advancing: 0 });
      }
      const s = patternStats.get(pattern);
      s.teams++;
      if (team.madePlayoffs) s.advancing++;
    }

    const patternsArr = [...patternStats.values()]
      .filter(p => p.teams >= 30)
      .map(p => ({
        pattern: p.pattern,
        teams: p.teams,
        advancing: p.advancing,
        advanceRate: Math.round((p.advancing / p.teams) * 1000) / 10,
      }))
      .sort((a, b) => b.teams - a.teams)
      .slice(0, 20);

    earlyRoundPatterns[`first${firstN}`] = patternsArr;
  }

  return { roundPositionRates, compositionRates, earlyRoundPatterns };
}

async function main() {
  await downloadSample(BBM_IV_R1_URL, SAMPLE_FILE, SAMPLE_BYTES);

  console.log("\nParsing CSV data...");
  const teams = await processSample(SAMPLE_FILE);

  console.log("\nComputing statistics...");
  const stats = computeTimingStats(teams);

  // Print some key stats
  console.log("\n=== ROUND 1 POSITION ADVANCE RATES ===");
  const r1 = stats.roundPositionRates[1];
  for (const pos of ["QB", "RB", "WR", "TE"]) {
    console.log(`  ${pos}: ${r1[pos].rate}% (${r1[pos].teams} teams)`);
  }

  console.log("\n=== TOP 10 COMPOSITIONS BY SAMPLE SIZE ===");
  stats.compositionRates.slice(0, 10).forEach(c => {
    console.log(`  QB${c.QB} RB${c.RB} WR${c.WR} TE${c.TE}: ${c.advanceRate}% (${c.teams} teams)`);
  });

  console.log("\n=== ROUND 1 PICK PATTERNS ===");
  stats.earlyRoundPatterns.first1?.forEach(p => {
    console.log(`  ${p.pattern}: ${p.advanceRate}% (${p.teams} teams)`);
  });

  const output = {
    source: "Best Ball Mania IV 2023 R1 (200MB sample)",
    generatedAt: new Date().toISOString(),
    roundPositionRates: stats.roundPositionRates,
    compositionRates: stats.compositionRates,
    earlyRoundPatterns: stats.earlyRoundPatterns,
  };

  await writeFile(OUTPUT_FILE, JSON.stringify(output, null, 2));
  console.log(`\nOutput written to ${OUTPUT_FILE}`);
}

main().catch(console.error);
