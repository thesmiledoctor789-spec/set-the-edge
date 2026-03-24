/**
 * bbmLookup.ts — TypeScript port of bbmData.js for server-side use.
 *
 * Loads bbmAdvanceData.json from the filesystem at startup.
 * Provides direct roster-state lookups: getRecommendation(counts, round)
 *
 * Data source: bbm_advance_rate_data.json
 * 1,950 pre-computed roster states from BBM II/III/IV/V historical data.
 */

import { readFileSync } from "fs";
import path from "path";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface PositionCounts {
  QB: number;
  RB: number;
  WR: number;
  TE: number;
}

export type RecommendationLabel = "BEST" | "NEUTRAL" | "CAUTION" | "AVOID";

export interface PositionRecommendation {
  position: string;
  projected_advance_rate: number;
  delta_vs_baseline: number;
  best_comp_match?: string;
  best_comp_ar?: number;
  confidence?: string;
  round_signal?: number;
  label: RecommendationLabel;
}

export interface PreviewAlternative {
  position: string;
  ar: number;
  label: RecommendationLabel;
}

export interface PreviewRound {
  round: number;
  recommended_position: string;
  projected_ar: number;
  alternatives: PreviewAlternative[];
}

export interface RosterStateEntry {
  round?: number;
  recommendations: PositionRecommendation[];
  preview: PreviewRound[];
}

export interface BBMAdvanceData {
  meta: {
    version: string;
    sources: string[];
    total_teams_analyzed: number;
    average_advance_rate: number;
    unique_compositions: number;
    description: string;
  };
  round_by_round_rates: Record<string, Record<string, number>>;
  compositions: Array<{
    build: string;
    QB: number;
    RB: number;
    WR: number;
    TE: number;
    advance_rate: number;
    sample_size: number;
    confidence: string;
  }>;
  te_count_analysis: Record<string, unknown>;
  key_insights: {
    wr_r1_advance: number;
    rb_r1_advance: number;
    te_r1_advance: number;
    qb_mid_rounds_advance: number;
    qb_early_rounds_advance: number;
    qb_best_rounds: number[];
  };
  roster_state_lookup: Record<string, RosterStateEntry>;
}

// ─── True BBM advance rate baselines (full field, all rounds) ─────────────────
// Source: RotoViz Underdog Best Ball Roster Construction Explorer, BBM II-V 2021-2024
// These are the correct baselines for the full ~2M team population.
export const TRUE_BASELINES = {
  playoffs: 16.7,    // R1 → Playoffs (top 6 of 12 per room)
  semiFinals: 1.28,  // → Semi-Finals
  finals: 0.08,      // → Finals (champion)
  // Our data is from R3 only (semifinalists), where advance rate is top 4 of 12 = 33.3%
  r3Baseline: 25,    // stated baseline in bbmAdvanceData.json meta
  // Scale factor to convert R3-calibrated values to Playoff-level estimates
  r3ToPlayoffScale: 16.7 / 25, // ≈ 0.668
};

// ─── Load data ────────────────────────────────────────────────────────────────

function loadBBMData(): BBMAdvanceData {
  // __dirname = dist/ at runtime (from esbuild banner), so we look for the JSON there
  const candidates = [
    path.resolve(__dirname, "bbmAdvanceData.json"),
    path.resolve(__dirname, "../bbmAdvanceData.json"),
    path.resolve(__dirname, "../../src/lib/bbmAdvanceData.json"),
  ];

  for (const candidate of candidates) {
    try {
      const raw = readFileSync(candidate, "utf-8");
      const parsed = JSON.parse(raw) as BBMAdvanceData;
      console.log(`[BBM] Loaded advance data from ${candidate}: ${Object.keys(parsed.roster_state_lookup).length} roster states`);
      return parsed;
    } catch {
      // try next
    }
  }
  throw new Error("bbmAdvanceData.json not found in any expected location");
}

const DATA: BBMAdvanceData = loadBBMData();

// ─── Core lookup ──────────────────────────────────────────────────────────────

/**
 * Given roster counts and current round, returns pre-computed recommendations.
 * Falls back to round-signal-based recommendations for unknown roster states.
 */
export function getRecommendation(counts: PositionCounts, round: number): RosterStateEntry {
  const key = `${counts.QB || 0}-${counts.RB || 0}-${counts.WR || 0}-${counts.TE || 0}`;
  const entry = DATA.roster_state_lookup[key];
  if (entry) return entry;
  return getFallbackRecommendation(counts, round);
}

/**
 * Round-by-round advance rates for the given draft round.
 * Used for the Historical round chart and as fallback data.
 */
export function getRoundSignals(round: number): Record<string, number> {
  const rnd = Math.min(Math.max(round, 1), 12);
  return DATA.round_by_round_rates[String(rnd)] ?? DATA.round_by_round_rates["12"] ?? {};
}

/**
 * Key strategic insights from the BBM dataset.
 */
export function getKeyInsights() {
  return DATA.key_insights;
}

/**
 * Compositions sorted by advance rate (filtered by min sample size).
 */
export function getCompositions(minSample = 50) {
  return DATA.compositions
    .filter(c => c.sample_size >= minSample)
    .sort((a, b) => b.advance_rate - a.advance_rate);
}

/**
 * TE count analysis data.
 */
export function getTECountData() {
  return DATA.te_count_analysis;
}

/**
 * Meta information about the dataset.
 */
export function getMeta() {
  return DATA.meta;
}

/**
 * All round_by_round_rates data for Historical page.
 */
export function getAllRoundRates() {
  return DATA.round_by_round_rates;
}

// ─── Fallback ─────────────────────────────────────────────────────────────────

function getFallbackRecommendation(counts: PositionCounts, round: number): RosterStateEntry {
  const signals = getRoundSignals(round);
  const positions = ["QB", "RB", "WR", "TE"] as const;
  const baseline = DATA.meta.average_advance_rate;

  const recs: PositionRecommendation[] = positions.map(pos => {
    const rate = signals[pos] ?? baseline;
    const delta = rate - baseline;
    let label: RecommendationLabel = "NEUTRAL";
    if (pos === "TE" && round <= 3) label = "AVOID";
    else if (delta >= 3) label = "BEST";
    else if (delta >= 0) label = "NEUTRAL";
    else if (delta >= -3) label = "CAUTION";
    else label = "AVOID";
    return {
      position: pos,
      projected_advance_rate: rate,
      delta_vs_baseline: parseFloat(delta.toFixed(1)),
      confidence: "LOW",
      round_signal: rate,
      label,
    };
  });

  recs.sort((a, b) => b.projected_advance_rate - a.projected_advance_rate);
  return { round, recommendations: recs, preview: [] };
}
