/**
 * BBM Multi-Season Data Processing Script
 * 
 * Processes R3 (semifinals) data from BBM IV and BBM V.
 * 
 * Methodology: Within each 12-team draft room, top 4 by roster_points advance.
 * This is 100% deterministic — no need for the (often missing) made_playoffs column.
 * 
 * Sources:
 * - BBM IV R3 (2023 season): /tmp/bbm_iv_r3.csv  [7,056 teams, 441 rooms]
 * - BBM V R3 (2024 season):  /tmp/bbm_v_r3.csv   [8,624 teams, ~539 rooms]
 * 
 * Combined: ~15,680 real teams with real advance outcomes.
 */

import { createReadStream } from "fs";
import { writeFile } from "fs/promises";
import { createInterface } from "readline";

const FILES = [
  { path: "/tmp/bbm_iv_r3.csv", season: "BBM_IV_2023" },
  { path: "/tmp/bbm_v_r3.csv",  season: "BBM_V_2024" },
];
const OUTPUT_FILE = "/home/runner/workspace/artifacts/api-server/src/lib/bbmRealData.json";
const POSITIONS = ["QB", "RB", "WR", "TE"];
const MAX_ROUND = 20;

async function parseCSVFile(filePath, season, onRow) {
  let headerParsed = false;
  let colMap = {};
  let rowCount = 0;

  const rl = createInterface({ input: createReadStream(filePath), crlfDelay: Infinity });

  for await (const line of rl) {
    if (!headerParsed) {
      line.split(",").forEach((col, i) => { colMap[col.trim()] = i; });
      headerParsed = true;
      continue;
    }
    const cols = line.split(",");
    if (cols.length >= 20) {
      onRow(cols, colMap, season);
      rowCount++;
    }
  }
  return rowCount;
}

async function processAllFiles() {
  // Combined team registry: `season:teamId` → team data
  const allTeams = new Map();

  for (const { path, season } of FILES) {
    let rows = 0;
    await parseCSVFile(path, season, (cols, colMap) => {
      const teamId   = `${season}:${cols[colMap["tournament_entry_id"]]?.trim()}`;
      const draftId  = `${season}:${cols[colMap["draft_id"]]?.trim()}`;
      const position = cols[colMap["position_name"]]?.trim();
      const pickRound = parseInt(cols[colMap["team_pick_number"]]?.trim());
      const rosterPts = parseFloat(cols[colMap["roster_points"]]?.trim());
      if (!teamId || !draftId || !position || isNaN(pickRound)) return;
      if (!allTeams.has(teamId)) {
        allTeams.set(teamId, { picks: [], draftId, rosterPoints: 0, season });
      }
      const t = allTeams.get(teamId);
      if (!isNaN(rosterPts) && rosterPts > 0) t.rosterPoints = rosterPts;
      if (POSITIONS.includes(position)) t.picks.push({ round: pickRound, position });
      rows++;
    });
    console.log(`  ${season}: ${rows.toLocaleString()} rows`);
  }

  console.log(`\nTotal unique teams loaded: ${allTeams.size.toLocaleString()}`);

  // Group into draft rooms
  const draftRooms = new Map();
  for (const [teamId, team] of allTeams.entries()) {
    if (!draftRooms.has(team.draftId)) draftRooms.set(team.draftId, []);
    draftRooms.get(team.draftId).push(teamId);
  }

  // Determine advance: top 4 per room (skip rooms with < 8 teams = incomplete)
  const advancing = new Set();
  let completeRooms = 0;
  let skippedRooms = 0;
  const roomSizes = [];

  for (const [, roomTeams] of draftRooms.entries()) {
    if (roomTeams.length < 8) { skippedRooms++; continue; }
    completeRooms++;
    roomSizes.push(roomTeams.length);
    const sorted = roomTeams
      .map(id => ({ id, pts: allTeams.get(id)?.rosterPoints ?? 0 }))
      .sort((a, b) => b.pts - a.pts);
    for (let i = 0; i < 4; i++) {
      if (sorted[i]) advancing.add(sorted[i].id);
    }
  }

  const avgRoomSize = roomSizes.reduce((a, b) => a + b, 0) / roomSizes.length;
  console.log(`Complete rooms (≥8 teams): ${completeRooms} (avg size: ${avgRoomSize.toFixed(1)})`);
  console.log(`Skipped rooms (<8 teams): ${skippedRooms}`);
  console.log(`Advancing teams: ${advancing.size} / ${allTeams.size} = ${(advancing.size/allTeams.size*100).toFixed(1)}%`);

  return { allTeams, advancing };
}

function buildRoundPositionRates(allTeams, advancing) {
  const roundData = {};
  for (let r = 1; r <= MAX_ROUND; r++) {
    roundData[r] = {};
    for (const pos of POSITIONS) roundData[r][pos] = { totalTeams: 0, advancingTeams: 0 };
  }

  for (const [id, team] of allTeams.entries()) {
    if (team.picks.length < 12) continue;
    const adv = advancing.has(id);
    for (const pick of team.picks) {
      if (pick.round < 1 || pick.round > MAX_ROUND) continue;
      const stat = roundData[pick.round][pick.position];
      if (stat) { stat.totalTeams++; if (adv) stat.advancingTeams++; }
    }
  }

  const result = {};
  for (let r = 1; r <= MAX_ROUND; r++) {
    result[r] = {};
    for (const pos of POSITIONS) {
      const s = roundData[r][pos];
      result[r][pos] = {
        teams: s.totalTeams,
        advancing: s.advancingTeams,
        advanceRate: s.totalTeams >= 50
          ? parseFloat((s.advancingTeams / s.totalTeams * 100).toFixed(1))
          : null,
      };
    }
  }
  return result;
}

function buildCompositionRates(allTeams, advancing, minTeams = 10) {
  const stats = new Map();
  for (const [id, team] of allTeams.entries()) {
    if (team.picks.length < 12) continue;
    const counts = { QB: 0, RB: 0, WR: 0, TE: 0 };
    for (const pick of team.picks) {
      if (pick.position in counts) counts[pick.position]++;
    }
    const key = `${counts.QB}_${counts.RB}_${counts.WR}_${counts.TE}`;
    if (!stats.has(key)) stats.set(key, { QB: counts.QB, RB: counts.RB, WR: counts.WR, TE: counts.TE, teams: 0, advancing: 0 });
    const s = stats.get(key);
    s.teams++;
    if (advancing.has(id)) s.advancing++;
  }
  return [...stats.values()]
    .filter(s => s.teams >= minTeams)
    .map(s => ({
      QB: s.QB, RB: s.RB, WR: s.WR, TE: s.TE,
      teams: s.teams,
      advancing: s.advancing,
      advanceRate: parseFloat((s.advancing / s.teams * 100).toFixed(1)),
    }))
    .sort((a, b) => b.teams - a.teams);
}

function buildFirstPickRates(allTeams, advancing) {
  const stats = {};
  for (const pos of POSITIONS) stats[pos] = { teams: 0, advancing: 0 };
  for (const [id, team] of allTeams.entries()) {
    if (team.picks.length < 12) continue;
    const round1 = team.picks.find(p => p.round === 1);
    if (!round1 || !(round1.position in stats)) continue;
    stats[round1.position].teams++;
    if (advancing.has(id)) stats[round1.position].advancing++;
  }
  const result = {};
  for (const [pos, s] of Object.entries(stats)) {
    result[pos] = {
      teams: s.teams,
      advancing: s.advancing,
      advanceRate: s.teams >= 20 ? parseFloat((s.advancing / s.teams * 100).toFixed(1)) : null,
    };
  }
  return result;
}

function buildQBTimingRates(allTeams, advancing) {
  const buckets = {
    early: { label: "rounds 1-5",  teams: 0, adv: 0 },
    mid:   { label: "rounds 6-10", teams: 0, adv: 0 },
    late:  { label: "rounds 11+",  teams: 0, adv: 0 },
    none:  { label: "no QB",       teams: 0, adv: 0 },
  };
  for (const [id, team] of allTeams.entries()) {
    if (team.picks.length < 12) continue;
    const qbs = team.picks.filter(p => p.position === "QB").sort((a, b) => a.round - b.round);
    const adv = advancing.has(id) ? 1 : 0;
    if (qbs.length === 0) { buckets.none.teams++; buckets.none.adv += adv; }
    else if (qbs[0].round <= 5)  { buckets.early.teams++; buckets.early.adv += adv; }
    else if (qbs[0].round <= 10) { buckets.mid.teams++;   buckets.mid.adv   += adv; }
    else                          { buckets.late.teams++;  buckets.late.adv  += adv; }
  }
  const result = {};
  for (const [key, b] of Object.entries(buckets)) {
    result[key] = {
      rounds: b.label,
      teams: b.teams,
      advanceRate: b.teams >= 20 ? parseFloat((b.adv / b.teams * 100).toFixed(1)) : null,
    };
  }
  return result;
}

function buildSeasonBreakdown(allTeams, advancing) {
  const seasons = {};
  for (const [id, team] of allTeams.entries()) {
    if (team.picks.length < 12) continue;
    if (!seasons[team.season]) seasons[team.season] = { teams: 0, advancing: 0 };
    seasons[team.season].teams++;
    if (advancing.has(id)) seasons[team.season].advancing++;
  }
  const result = {};
  for (const [s, d] of Object.entries(seasons)) {
    result[s] = {
      teams: d.teams,
      advancing: d.advancing,
      advanceRate: parseFloat((d.advancing / d.teams * 100).toFixed(1)),
    };
  }
  return result;
}

async function main() {
  console.log("=== BBM Multi-Season R3 Semifinals Processing ===\n");

  const { allTeams, advancing } = await processAllFiles();

  const validTeams = [...allTeams.values()].filter(t => t.picks.length >= 12).length;
  const overallAdvanceRate = parseFloat((advancing.size / validTeams * 100).toFixed(1));

  console.log(`\nValid teams (≥12 picks): ${validTeams.toLocaleString()}`);
  console.log(`Overall advance rate: ${overallAdvanceRate}%`);

  const roundPositionRates = buildRoundPositionRates(allTeams, advancing);
  const compositionRates = buildCompositionRates(allTeams, advancing);
  const firstPickRates = buildFirstPickRates(allTeams, advancing);
  const qbTimingRates = buildQBTimingRates(allTeams, advancing);
  const seasonBreakdown = buildSeasonBreakdown(allTeams, advancing);

  console.log("\n=== First Pick Advance Rates (real BBM data) ===");
  for (const [pos, d] of Object.entries(firstPickRates)) {
    console.log(`  ${pos} round 1: ${d.advanceRate ?? 'n/a'}% (${d.teams.toLocaleString()} teams)`);
  }

  console.log("\n=== QB Timing Rates ===");
  for (const [, d] of Object.entries(qbTimingRates)) {
    console.log(`  QB ${d.rounds}: ${d.advanceRate ?? 'n/a'}% (${d.teams.toLocaleString()} teams)`);
  }

  console.log("\n=== Round-by-Round Rates (rounds 1-8) ===");
  for (let r = 1; r <= 8; r++) {
    const row = roundPositionRates[r];
    const fmt = pos => `${pos}=${row[pos]?.advanceRate ?? '—'}%(n=${row[pos]?.teams ?? 0})`;
    console.log(`  Rd ${r}: ${fmt("QB")} | ${fmt("RB")} | ${fmt("WR")} | ${fmt("TE")}`);
  }

  console.log("\n=== Top 15 Compositions ===");
  compositionRates.slice(0, 15).forEach(c => {
    console.log(`  QB${c.QB} RB${c.RB} WR${c.WR} TE${c.TE}: ${c.advanceRate}% (${c.teams} teams)`);
  });

  console.log("\n=== Season Breakdown ===");
  for (const [s, d] of Object.entries(seasonBreakdown)) {
    console.log(`  ${s}: ${d.teams} teams, ${d.advanceRate}% advance`);
  }

  const output = {
    source: "Best Ball Mania IV (2023) + Best Ball Mania V (2024) - Real Data",
    description: `Combined R3 semifinals data from BBM IV and BBM V. Advance = top 4 of each 12-team room by total roster_points. ${validTeams.toLocaleString()} teams across both seasons.`,
    generatedAt: new Date().toISOString(),
    totalTeams: validTeams,
    advancingTeams: advancing.size,
    overallAdvanceRate,
    seasons: seasonBreakdown,
    firstPickAdvanceRates: firstPickRates,
    earlyQBAdvanceRates: qbTimingRates,
    roundPositionRates,
    compositionRates,
  };

  await writeFile(OUTPUT_FILE, JSON.stringify(output, null, 2));
  console.log(`\n✓ Output written to ${OUTPUT_FILE}`);
}

main().catch(console.error);
