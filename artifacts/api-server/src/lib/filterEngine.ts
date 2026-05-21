/**
 * filterEngine.ts — RotoViz-style filter engine for BBM historical data.
 *
 * Loads compact per-team binary datasets produced by process-bbm-filter-data.mjs.
 * Each dataset encodes the round at which each position was drafted using
 * `*_round` field names (e.g. wr1_round, qb1_round) and whether the team advanced.
 *
 * applyFilters() supports exact and comparison conditions and runs in < 50ms
 * for the full 1.96M team population (all four seasons) with 4 conditions.
 */

import { readFileSync, existsSync } from "fs";
import path from "path";

// ─── Types ──────────────────────────────────────────────────────────────────────

export interface FilterCondition {
  field: string;  // e.g. "wr1_round", "qb1_round", "rb2_round", "te1_round"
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
const BYTES_PER_TEAM = 23;

// Field layout within the 23-byte per-team record (must match process-bbm-filter-data.mjs)
// Fields use _round suffix for all pick-round fields.
const FIELD_IDX: Record<string, number> = {
  wr1_round: 0, wr2_round: 1, wr3_round: 2, wr4_round: 3, wr5_round: 4, wr6_round: 5,
  rb1_round: 6, rb2_round: 7, rb3_round: 8, rb4_round: 9, rb5_round: 10, rb6_round: 11,
  qb1_round: 12, qb2_round: 13, qb3_round: 14,
  te1_round: 15, te2_round: 16, te3_round: 17,
  qb_total: 18, rb_total: 19, wr_total: 20, te_total: 21,
  adv: 22,
};

// Max occurrence index tracked per position (matches full field coverage above)
const MAX_OCC: Record<string, number> = { WR: 6, RB: 6, QB: 3, TE: 3 };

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

    // Decompose row-major buffer into columnar Uint8Arrays (faster iteration in filter loop)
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
    // lte/lt/gt/gte treat 0 as "not taken" — 0 never matches round-based comparisons
    case "lte": return val !== 0 && val <= target;
    case "lt":  return val !== 0 && val < target;
    case "gte": return val !== 0 && val >= target;
    case "gt":  return val !== 0 && val > target;
    default:    return false;
  }
}

// ─── Core filter ────────────────────────────────────────────────────────────────

/**
 * Apply filter conditions across one or more seasons.
 * Conditions use field names with _round suffix (e.g. "wr1_round", "qb2_round").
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
      const advCol = season.cols["adv"];
      let adv = 0;
      for (let i = 0; i < n; i++) if (advCol[i]) adv++;
      totalCount += n;
      totalAdvancing += adv;
      continue;
    }

    // Pre-fetch column arrays for each condition (avoids map lookup in hot inner loop)
    const condCols: Uint8Array[] = [];
    const condOps: string[] = [];
    const condVals: number[] = [];
    for (const cond of conditions) {
      const col = season.cols[cond.field];
      if (!col) continue;  // unknown field — skip this condition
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
 * Used by filter-top-builds to find the best final builds in the filtered population.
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

    const advCol   = season.cols["adv"]!;
    const qbTot    = season.cols["qb_total"]!;
    const rbTot    = season.cols["rb_total"]!;
    const wrTot    = season.cols["wr_total"]!;
    const teTot    = season.cols["te_total"]!;

    for (let i = 0; i < n; i++) {
      let match = true;
      for (let c = 0; c < nc; c++) {
        if (!applyOp(condCols[c][i], condOps[c], condVals[c])) { match = false; break; }
      }
      if (!match) continue;

      totalCount++;
      const isAdv = advCol[i] === 1;
      if (isAdv) totalAdvancing++;

      const compKey = `${qbTot[i]}-${rbTot[i]}-${wrTot[i]}-${teTot[i]}`;
      const entry = compMap.get(compKey);
      if (entry) { entry.teams++; if (isAdv) entry.advancing++; }
      else compMap.set(compKey, { teams: 1, advancing: isAdv ? 1 : 0 });
    }
  }

  const advanceRate = totalCount > 0 ? totalAdvancing / totalCount * 100 : 0;

  // Build top compositions list — minimum 200 teams for statistical reliability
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
  // Stable sort: primary by AR desc, secondary by team count desc (more data = more reliable).
  // Tiebreaking by teams ensures 2-5-8-3 vs 2-4-9-3 with identical rounded AR always resolve
  // the same way across calls, preventing the option-card/Build-Target build flip (bug 3).
  topCompositions.sort((a, b) =>
    b.advanceRate !== a.advanceRate
      ? b.advanceRate - a.advanceRate
      : b.teams - a.teams,
  );

  return {
    count: totalCount,
    advancingCount: totalAdvancing,
    advanceRate: parseFloat(advanceRate.toFixed(2)),
    totalTeams: grandTotal,
    seasonsUsed: seasons,
    lowSample: totalCount < LOW_SAMPLE_THRESHOLD,
    topCompositions: topCompositions.slice(0, 50),
  };
}

// ─── Picks → Conditions ──────────────────────────────────────────────────────────

/**
 * Convert an ordered list of logged picks (with round numbers) into filter conditions.
 * Field names use the _round suffix: "wr1_round", "qb2_round", etc.
 *
 * Example: [{position:"WR",round:1},{position:"WR",round:2},{position:"RB",round:3}]
 *   → [{field:"wr1_round",op:"eq",value:1},{field:"wr2_round",op:"eq",value:2},{field:"rb1_round",op:"eq",value:3}]
 */
export function picksToConditions(picks: PickForFilter[]): FilterCondition[] {
  const counts: Record<string, number> = { QB: 0, RB: 0, WR: 0, TE: 0 };
  const conditions: FilterCondition[] = [];

  for (const pick of picks) {
    const pos = pick.position?.toUpperCase();
    if (!pos || !(pos in counts)) continue;
    counts[pos]++;
    const nth = counts[pos];
    const fieldKey = `${pos.toLowerCase()}${nth}_round`;
    if (nth > (MAX_OCC[pos] ?? 3)) continue;  // beyond tracked occurrence range
    if (!(fieldKey in FIELD_IDX)) continue;
    conditions.push({ field: fieldKey, op: "eq", value: pick.round });
  }

  return conditions;
}

/**
 * For a hypothetical next pick of the given position at the given round,
 * return the additional filter condition (based on how many of that position
 * are already in picks).
 *
 * Returns null if the nth occurrence of this position isn't tracked (beyond MAX_OCC).
 */
export function hypotheticalCondition(
  picks: PickForFilter[],
  position: string,
  round: number,
): FilterCondition | null {
  const pos = position.toUpperCase();
  const count = picks.filter(p => p.position?.toUpperCase() === pos).length;
  const nth = count + 1;
  const fieldKey = `${pos.toLowerCase()}${nth}_round`;
  if (nth > (MAX_OCC[pos] ?? 3) || !(fieldKey in FIELD_IDX)) return null;
  return { field: fieldKey, op: "eq", value: round };
}

// ─── Self-test ───────────────────────────────────────────────────────────────────

export function selfTest(): void {
  const loaded = getLoadedSeasonKeys();
  if (loaded.length === 0) { console.log("[filterEngine:test] No data loaded — skipping."); return; }

  const full = applyFilters([]);
  console.log(`[filterEngine:test] Full population: ${full.count.toLocaleString()} teams, ${full.advanceRate.toFixed(2)}% AR`);

  const wr1R1 = applyFilters([{ field: "wr1_round", op: "eq", value: 1 }]);
  console.log(`[filterEngine:test] wr1_round=1: ${wr1R1.count.toLocaleString()} teams, ${wr1R1.advanceRate.toFixed(2)}% AR`);

  const conds = picksToConditions([
    { position: "WR", round: 1 },
    { position: "WR", round: 2 },
    { position: "RB", round: 3 },
  ]);
  const filtered = applyFilters(conds);
  console.log(`[filterEngine:test] WR1=R1,WR2=R2,RB1=R3: ${filtered.count.toLocaleString()} teams, ${filtered.advanceRate.toFixed(2)}% AR`);
}
