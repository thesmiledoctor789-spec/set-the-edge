/**
 * seasonLoader.ts — loads and normalizes BBM season data files.
 *
 * Supports two composition formats:
 *   • New format (BBM2/3/5): Object-map with { qbCount, rbCount, wrCount, teCount, sampleSize, advancing, advanceRate }
 *   • Legacy format (BBM4 from bbmAdvanceData.json): Array with { QB, RB, WR, TE, r1_teams, r1_advance_rate }
 */

import { readFileSync } from "fs";
import path from "path";

export interface NormalizedComposition {
  build: string;
  qbCount: number;
  rbCount: number;
  wrCount: number;
  teCount: number;
  sampleSize: number;
  advancing: number;
  advanceRate: number;
  season: string;
}

export interface SeasonData {
  key: string;
  label: string;
  year: number;
  totalTeams: number;
  advanceRate: number;
  compositions: NormalizedComposition[];
  roundPositionRates: Record<string, Record<string, number | null>>;
}

// Season registry: key → { label, year, file }
const SEASON_REGISTRY: Record<string, { label: string; year: number; file: string }> = {
  BBM2: { label: "BBM II (2021)",  year: 2021, file: "bbmData_BBM2.json" },
  BBM3: { label: "BBM III (2022)", year: 2022, file: "bbmData_BBM3.json" },
  BBM4: { label: "BBM IV (2023)",  year: 2023, file: "bbmData_BBM4.json" },
  BBM5: { label: "BBM V (2024)",   year: 2024, file: "bbmData_BBM5.json" },
};

export const ALL_SEASON_KEYS = ["BBM2", "BBM3", "BBM4", "BBM5"] as const;

function getFilePath(filename: string): string {
  const candidates = [
    path.resolve(__dirname, filename),
    path.resolve(__dirname, `../${filename}`),
    path.resolve(__dirname, `../../src/lib/${filename}`),
  ];
  for (const c of candidates) {
    try {
      readFileSync(c, "utf-8");
      return c;
    } catch {
      // try next
    }
  }
  throw new Error(`Season file not found: ${filename}`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeEntry(e: Record<string, unknown>, seasonLabel: string): NormalizedComposition | null {
  // New format: { qbCount, rbCount, wrCount, teCount, sampleSize, advancing, advanceRate }
  // Also supports a pre-computed 'build' field to avoid re-deriving
  const hasNewFields = "qbCount" in e;
  // Legacy format: { QB, RB, WR, TE, r1_teams, r1_advance_rate }
  const hasLegacyFields = "QB" in e;

  let qb: number, rb: number, wr: number, te: number;
  let sampleSize: number, advancing: number, advanceRate: number;

  if (hasNewFields) {
    qb = Number(e.qbCount ?? 0);
    rb = Number(e.rbCount ?? 0);
    wr = Number(e.wrCount ?? 0);
    te = Number(e.teCount ?? 0);
    sampleSize  = Number(e.sampleSize ?? 0);
    advancing   = Number(e.advancing ?? 0);
    advanceRate = Number(e.advanceRate ?? 0);
  } else if (hasLegacyFields) {
    qb = Number(e.QB ?? 0);
    rb = Number(e.RB ?? 0);
    wr = Number(e.WR ?? 0);
    te = Number(e.TE ?? 0);
    sampleSize  = Number(e.r1_teams ?? e.sampleSize ?? 0);
    advanceRate = Number(e.r1_advance_rate ?? e.advanceRate ?? 0);
    advancing   = Number(e.r1_advancing ?? Math.round(sampleSize * advanceRate / 100));
  } else {
    return null; // Unknown format — skip
  }

  if (sampleSize < 100) return null; // Minimum sample filter

  return {
    build: `${qb}-${rb}-${wr}-${te}`,
    qbCount: qb, rbCount: rb, wrCount: wr, teCount: te,
    sampleSize, advancing, advanceRate,
    season: seasonLabel,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeCompositions(raw: any, seasonLabel: string): NormalizedComposition[] {
  const entries: Record<string, unknown>[] = Array.isArray(raw)
    ? raw as Record<string, unknown>[]
    : Object.values(raw) as Record<string, unknown>[];

  const comps: NormalizedComposition[] = [];
  for (const entry of entries) {
    const normalized = normalizeEntry(entry as Record<string, unknown>, seasonLabel);
    if (normalized) comps.push(normalized);
  }
  return comps;
}

// Cache loaded season data in memory
const _cache = new Map<string, SeasonData>();

export function loadSeason(key: string): SeasonData {
  if (_cache.has(key)) return _cache.get(key)!;

  const reg = SEASON_REGISTRY[key];
  if (!reg) throw new Error(`Unknown season key: ${key}`);

  const filePath = getFilePath(reg.file);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = JSON.parse(readFileSync(filePath, "utf-8")) as any;

  const compositions = normalizeCompositions(raw.compositions, reg.label);

  // totalTeams from meta (handle both formats):
  // New format (BBM2/3/5): meta.total_teams
  // Legacy format (BBM4):  meta.r1_teams or meta.total_teams_analyzed
  const meta = raw.meta ?? {};
  const totalTeams = Number(meta.total_teams ?? meta.r1_teams ?? meta.total_teams_analyzed ?? 0);
  const advanceRate = Number(meta.advance_rate ?? meta.average_advance_rate ?? 16.7);

  const season: SeasonData = {
    key,
    label: reg.label,
    year: reg.year,
    totalTeams,
    advanceRate,
    compositions,
    roundPositionRates: raw.round_by_round_rates ?? {},
  };

  console.log(`[SeasonLoader] Loaded ${key}: ${totalTeams.toLocaleString()} teams, ${compositions.length} compositions`);
  _cache.set(key, season);
  return season;
}

/**
 * Load multiple seasons, merging compositions with weighted-average advance rates.
 * Round rates are averaged across seasons (weighted by total teams).
 */
export function loadAndMergeSeasons(keys: string[]): {
  seasons: SeasonData[];
  combined: {
    totalTeams: number;
    compositions: NormalizedComposition[];
    roundPositionRates: Record<string, Record<string, number | null>>;
  };
} {
  const seasons = keys.map(k => loadSeason(k));
  const totalTeams = seasons.reduce((sum, s) => sum + s.totalTeams, 0);

  // Merge compositions: group by build, compute weighted average advance rate
  const compMap = new Map<string, { sampleSize: number; advancing: number; seasons: string[] }>();
  for (const s of seasons) {
    for (const c of s.compositions) {
      const existing = compMap.get(c.build);
      if (existing) {
        existing.sampleSize += c.sampleSize;
        existing.advancing  += c.advancing;
        if (!existing.seasons.includes(c.season)) existing.seasons.push(c.season);
      } else {
        compMap.set(c.build, { sampleSize: c.sampleSize, advancing: c.advancing, seasons: [c.season] });
      }
    }
  }

  const combined_compositions: NormalizedComposition[] = [];
  for (const [build, { sampleSize, advancing, seasons: seasonLabels }] of compMap.entries()) {
    const parts = build.split("-").map(Number);
    combined_compositions.push({
      build,
      qbCount: parts[0], rbCount: parts[1], wrCount: parts[2], teCount: parts[3],
      sampleSize,
      advancing,
      advanceRate: sampleSize > 0 ? parseFloat(((advancing / sampleSize) * 100).toFixed(2)) : 0,
      season: seasonLabels.join(", "),
    });
  }

  // Merge round_by_round_rates: weighted average
  const roundKeys = new Set<string>();
  for (const s of seasons) Object.keys(s.roundPositionRates).forEach(k => roundKeys.add(k));

  const combinedRates: Record<string, Record<string, number | null>> = {};
  for (const round of roundKeys) {
    combinedRates[round] = {};
    const positions = ["QB", "RB", "WR", "TE"];
    for (const pos of positions) {
      let weightedSum = 0, weightTotal = 0;
      for (const s of seasons) {
        const rate = s.roundPositionRates[round]?.[pos];
        if (rate !== null && rate !== undefined) {
          weightedSum += rate * s.totalTeams;
          weightTotal += s.totalTeams;
        }
      }
      combinedRates[round][pos] = weightTotal > 0
        ? parseFloat((weightedSum / weightTotal).toFixed(2))
        : null;
    }
  }

  return {
    seasons,
    combined: { totalTeams, compositions: combined_compositions, roundPositionRates: combinedRates },
  };
}

/** Pre-load all seasons at startup to avoid cold-load latency on first request */
export function preloadAllSeasons() {
  for (const key of ALL_SEASON_KEYS) {
    try {
      loadSeason(key);
    } catch (e) {
      console.warn(`[SeasonLoader] Could not preload ${key}:`, e);
    }
  }
}
