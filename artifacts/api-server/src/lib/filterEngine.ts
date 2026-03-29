/**
 * filterEngine.ts — RotoViz-style filter engine for BBM historical data.
 *
 * Loads compact per-team binary datasets produced by process-bbm-filter-data.mjs.
 * Each dataset encodes the round at which each position was drafted (wr1_round,
 * qb1_round, etc.) and whether the team advanced.
 *
 * applyFilters() supports exact and comparison conditions and runs in < 50ms
 * for 677K teams × 4 conditions on typical hardware.
 */

import { readFileSync, existsSync } from "fs";
import path from "path";

// ─── Types ──────────────────────────────────────────────────────────────────────

export interface FilterCondition {
  field: string;  // e.g. "wr1", "qb1", "rb2", "te1"
  op: "eq" | "lte" | "gte" | "lt" | "gt" | "ne";
  value: number;  // round number 1-18, or 0 = not taken
}

export interface FilterResult {
  count: number;         // teams matching the conditions
  advancingCount: number;
  advanceRate: number;   // 0-100
  totalTeams: number;    // grand total across used seasons
  seasonsUsed: string[];
  lowSample: boolean;    // true when count < LOW_SAMPLE_THRESHOLD
}

export interface CompositionResult {
  QB: number; RB: number; WR: number; TE: number;
  build: string;
  teams: number;         // teams with this build in filtered population
  advancing: number;
  advanceRate: number;
}

export interface FilterWithCompositionsResult extends FilterResult {
  topCompositions: CompositionResult[];
}

export interface PickForFilter {
  position: string;  // "QB" | "RB" | "WR" | "TE"
  round: number;     // 1-based round number
}

// ─── Constants ──────────────────────────────────────────────────────────────────

const LOW_SAMPLE_THRESHOLD = 200;
const BYTES_PER_TEAM = 18;

// Field layout within the 18-byte record (must match process-bbm-filter-data.mjs)
const FIELD_IDX: Record<string, number> = {
  wr1: 0, wr2: 1, wr3: 2, wr4: 3,
  rb1: 4, rb2: 5, rb3: 6, rb4: 7,
  qb1: 8, qb2: 9, qb3: 10,
  te1: 11, te2: 12,
  qb_total: 13, rb_total: 14, wr_total: 15, te_total: 16,
  adv: 17,
};

// Max occurrence index tracked per position (beyond this, picks aren't stored per-round)
const MAX_OCC: Record<string, number> = { WR: 4, RB: 4, QB: 3, TE: 2 };

// ─── Per-season columnar store ───────────────────────────────────────────────────

interface SeasonColumns {
  key: string;
  count: number;
  cols: Record<string, Uint8Array>;  // field → column array
}

const loadedSeasons = new Map<string, SeasonColumns>();
let initDone = false;

function resolveFilterFile(seasonKey: string): string | null {
  const filename = `bbmFilterData_${seasonKey}.json`;
  const __dirname = path.dirname(new URL(import.meta.url).pathname);
  const candidates = [
    path.resolve(__dirname, filename),
    path.resolve(__dirname, `../${filename}`),
    path.resolve(__dirname, `../../src/lib/${filename}`),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

function loadSeasonFile(seasonKey: string): boolean {
  const filePath = resolveFilterFile(seasonKey);
  if (!filePath) return false;

  try {
    const raw = JSON.parse(readFileSync(filePath, "utf-8"));
    const n: number = raw.count;
    const buf = Buffer.from(raw.data, "base64");
    const fields: string[] = raw.fields;
    const bpt: number = raw.bytesPerTeam ?? BYTES_PER_TEAM;

    // Decompose row-major buffer into columnar Uint8Arrays (faster iteration)
    const cols: Record<string, Uint8Array> = {};
    for (let f = 0; f < fields.length; f++) {
      const col = new Uint8Array(n);
      for (let i = 0; i < n; i++) col[i] = buf[i * bpt + f];
      cols[fields[f]] = col;
    }

    loadedSeasons.set(seasonKey, { key: seasonKey, count: n, cols });
    const advCount = raw.advancingCount ?? 0;
    const ar = n > 0 ? (advCount / n * 100).toFixed(2) : "0.00";
    console.log(`[filterEngine] Loaded ${seasonKey}: ${n.toLocaleString()} teams, ${advCount.toLocaleString()} advancing (${ar}%)`);
    return true;
  } catch (err) {
    // File exists but failed to parse — log and skip
    console.warn(`[filterEngine] Failed to load ${seasonKey}: ${err}`);
    return false;
  }
}

export function initFilterEngine(): void {
  if (initDone) return;
  initDone = true;
  for (const key of ["BBM2", "BBM3", "BBM4", "BBM5"]) {
    loadSeasonFile(key);
  }
  if (loadedSeasons.size === 0) {
    console.warn("[filterEngine] No filter data files found — filter endpoints will return empty results. Run scripts/process-bbm-filter-data.mjs to generate them.");
  } else {
    console.log(`[filterEngine] Ready — ${loadedSeasons.size} season(s) loaded`);
  }
}

export function getLoadedSeasonKeys(): string[] {
  return [...loadedSeasons.keys()];
}

// ─── Condition helpers ───────────────────────────────────────────────────────────

function applyOp(val: number, op: string, target: number): boolean {
  switch (op) {
    case "eq":  return val === target;
    case "ne":  return val !== target;
    case "lte": return val !== 0 && val <= target;  // 0 = "not taken" → never matches lte/lt/gt
    case "lt":  return val !== 0 && val < target;
    case "gte": return val !== 0 && val >= target;
    case "gt":  return val !== 0 && val > target;
    default:    return false;
  }
}

// ─── Core filter ────────────────────────────────────────────────────────────────

/**
 * Apply filter conditions across one or more seasons.
 * Returns count/advancing/advanceRate of matching teams.
 */
export function applyFilters(
  conditions: FilterCondition[],
  seasonKeys?: string[],
): FilterResult {
  const seasons = seasonKeys
    ? seasonKeys.filter(k => loadedSeasons.has(k))
    : [...loadedSeasons.keys()];

  let totalCount = 0, totalAdvancing = 0, grandTotal = 0;

  for (const key of seasons) {
    const season = loadedSeasons.get(key)!;
    const n = season.count;
    grandTotal += n;

    if (conditions.length === 0) {
      // No conditions: use full season stats
      const advCol = season.cols["adv"];
      let adv = 0;
      for (let i = 0; i < n; i++) if (advCol[i]) adv++;
      totalCount += n;
      totalAdvancing += adv;
      continue;
    }

    // Pre-fetch column arrays for each condition (avoid map lookup in inner loop)
    const condCols: Uint8Array[] = [];
    const condOps: string[] = [];
    const condVals: number[] = [];
    for (const cond of conditions) {
      const col = season.cols[cond.field];
      if (!col) continue;  // unknown field → skip this condition
      condCols.push(col);
      condOps.push(cond.op);
      condVals.push(cond.value);
    }
    const nc = condCols.length;
    const advCol = season.cols["adv"];

    let count = 0, advancing = 0;

    for (let i = 0; i < n; i++) {
      let match = true;
      for (let c = 0; c < nc; c++) {
        if (!applyOp(condCols[c][i], condOps[c], condVals[c])) { match = false; break; }
      }
      if (match) {
        count++;
        if (advCol[i]) advancing++;
      }
    }
    totalCount += count;
    totalAdvancing += advancing;
  }

  const advanceRate = totalCount > 0 ? totalAdvancing / totalCount * 100 : 0;
  return {
    count: totalCount,
    advancingCount: totalAdvancing,
    advanceRate: parseFloat(advanceRate.toFixed(2)),
    totalTeams: grandTotal,
    seasonsUsed: seasons,
    lowSample: totalCount < LOW_SAMPLE_THRESHOLD,
  };
}

/**
 * Like applyFilters but also aggregates composition data for the matching population.
 * Used by filter-top-builds.
 */
export function applyFiltersWithCompositions(
  conditions: FilterCondition[],
  seasonKeys?: string[],
): FilterWithCompositionsResult {
  const seasons = seasonKeys
    ? seasonKeys.filter(k => loadedSeasons.has(k))
    : [...loadedSeasons.keys()];

  let totalCount = 0, totalAdvancing = 0, grandTotal = 0;
  const compMap = new Map<string, { teams: number; advancing: number }>();

  for (const key of seasons) {
    const season = loadedSeasons.get(key)!;
    const n = season.count;
    grandTotal += n;

    const condCols: Uint8Array[] = [];
    const condOps: string[] = [];
    const condVals: number[] = [];
    for (const cond of conditions) {
      const col = season.cols[cond.field];
      if (!col) continue;
      condCols.push(col);
      condOps.push(cond.op);
      condVals.push(cond.value);
    }
    const nc = condCols.length;

    const advCol    = season.cols["adv"]!;
    const qbTotCol  = season.cols["qb_total"]!;
    const rbTotCol  = season.cols["rb_total"]!;
    const wrTotCol  = season.cols["wr_total"]!;
    const teTotCol  = season.cols["te_total"]!;

    for (let i = 0; i < n; i++) {
      let match = true;
      for (let c = 0; c < nc; c++) {
        if (!applyOp(condCols[c][i], condOps[c], condVals[c])) { match = false; break; }
      }
      if (!match) continue;

      totalCount++;
      const isAdv = advCol[i] === 1;
      if (isAdv) totalAdvancing++;

      const compKey = `${qbTotCol[i]}-${rbTotCol[i]}-${wrTotCol[i]}-${teTotCol[i]}`;
      const entry = compMap.get(compKey);
      if (entry) { entry.teams++; if (isAdv) entry.advancing++; }
      else compMap.set(compKey, { teams: 1, advancing: isAdv ? 1 : 0 });
    }
  }

  const advanceRate = totalCount > 0 ? totalAdvancing / totalCount * 100 : 0;

  // Build top compositions list, filtered to minimum 200 teams for reliability
  const topCompositions: CompositionResult[] = [];
  for (const [build, { teams, advancing }] of compMap.entries()) {
    if (teams < 200) continue;
    const [QB, RB, WR, TE] = build.split("-").map(Number);
    topCompositions.push({
      QB, RB, WR, TE, build,
      teams, advancing,
      advanceRate: parseFloat((advancing / teams * 100).toFixed(2)),
    });
  }
  topCompositions.sort((a, b) => b.advanceRate - a.advanceRate);

  return {
    count: totalCount,
    advancingCount: totalAdvancing,
    advanceRate: parseFloat(advanceRate.toFixed(2)),
    totalTeams: grandTotal,
    seasonsUsed: seasons,
    lowSample: totalCount < LOW_SAMPLE_THRESHOLD,
    topCompositions: topCompositions.slice(0, 10),
  };
}

// ─── Picks → Conditions ──────────────────────────────────────────────────────────

/**
 * Convert an ordered list of logged picks (with round numbers) into filter conditions.
 *
 * Example: [{position:"WR", round:1}, {position:"WR", round:2}, {position:"RB", round:3}]
 *   → [{field:"wr1", op:"eq", value:1}, {field:"wr2", op:"eq", value:2}, {field:"rb1", op:"eq", value:3}]
 */
export function picksToConditions(picks: PickForFilter[]): FilterCondition[] {
  const counts: Record<string, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  const conditions: FilterCondition[] = [];

  for (const pick of picks) {
    const pos = pick.position?.toUpperCase();
    if (!pos || !(pos in counts)) continue;
    counts[pos]++;
    const nth = counts[pos];
    const fieldKey = `${pos.toLowerCase()}${nth}`;
    if (nth > (MAX_OCC[pos] ?? 2)) continue;  // beyond tracked occurrence count
    if (!(fieldKey in FIELD_IDX)) continue;
    conditions.push({ field: fieldKey, op: "eq", value: pick.round });
  }

  return conditions;
}

/**
 * For a given position picked at a given round (hypothetical next pick),
 * determine the field name based on how many of that position are already in picks.
 */
export function hypotheticalCondition(
  picks: PickForFilter[],
  position: string,
  round: number,
): FilterCondition | null {
  const pos = position.toUpperCase();
  const count = picks.filter(p => p.position?.toUpperCase() === pos).length;
  const nth = count + 1;
  const fieldKey = `${pos.toLowerCase()}${nth}`;
  if (nth > (MAX_OCC[pos] ?? 2) || !(fieldKey in FIELD_IDX)) return null;
  return { field: fieldKey, op: "eq", value: round };
}

// ─── Self-test (dry run) ─────────────────────────────────────────────────────────

export function selfTest(): void {
  const loaded = getLoadedSeasonKeys();
  if (loaded.length === 0) { console.log("[filterEngine:test] No data loaded — skipping."); return; }

  // Test 1: no conditions (should return full population)
  const full = applyFilters([]);
  console.log(`[filterEngine:test] Full population: ${full.count.toLocaleString()} teams, ${full.advanceRate.toFixed(2)}% AR`);

  // Test 2: WR1 in round 1 (very specific)
  const wr1R1 = applyFilters([{ field: "wr1", op: "eq", value: 1 }]);
  console.log(`[filterEngine:test] WR1=round1: ${wr1R1.count.toLocaleString()} teams, ${wr1R1.advanceRate.toFixed(2)}% AR`);

  // Test 3: picks → conditions
  const conds = picksToConditions([
    { position: "WR", round: 1 },
    { position: "WR", round: 2 },
    { position: "RB", round: 3 },
  ]);
  const filtered = applyFilters(conds);
  console.log(`[filterEngine:test] WR1=1,WR2=2,RB1=3: ${filtered.count.toLocaleString()} teams, ${filtered.advanceRate.toFixed(2)}% AR`);
}
