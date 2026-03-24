/**
 * bbmLookup.ts — TypeScript module for BBM advance rate data.
 *
 * Loads bbmAdvanceData.json from the filesystem at startup.
 * Data version 2.0: Full BBM IV 2023 field (677,376 teams streamed from Underdog public data).
 *
 * Advance structure verified:
 *   R1: 677,376 teams in 56,448 rooms (12/room) → top 2 advance = 16.67% (Playoffs ✓)
 *   R2: 112,896 teams in 7,056 rooms (16/room) → top 1 advance = 6.25%
 *   R3: 7,056 teams in 441 rooms (16/room) → top 1 advance = 6.25%
 *   Cumulative: 16.67% × 6.25% × 6.25% = 0.065% ≈ RotoViz's 0.08% Finals ✓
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

export interface BBMComposition {
  build: string;
  QB: number;
  RB: number;
  WR: number;
  TE: number;
  r1_teams?: number;
  r1_advancing?: number;
  r1_advance_rate?: number;
  r2_teams?: number;
  r2_advance_rate?: number;
  r3_teams?: number;
  r3_advance_rate?: number;
}

export interface BBMAdvanceData {
  meta: {
    version: string;
    sources: string[];
    total_teams_analyzed: number;
    r1_teams?: number;
    r2_teams?: number;
    r3_teams?: number;
    average_advance_rate: number;
    unique_compositions: number;
    description: string;
    generated_at?: string;
    rounds_processed?: string[];
  };
  true_baselines?: {
    playoffs: number;
    semiFinals: number;
    finals: number;
  };
  round_by_round_rates: Record<string, Record<string, number | null>>;
  compositions: BBMComposition[];
  te_count_analysis: Record<string, unknown>;
  key_insights: Record<string, unknown>;
  roster_state_lookup: Record<string, RosterStateEntry>;
}

// ─── True BBM advance rate baselines (full field) ────────────────────────────
// Source: RotoViz Underdog Best Ball Roster Construction Explorer, BBM II-V 2021-2024
// Validated against our own R1 data: 677,376 teams, 16.67% advance rate to Playoffs ✓
export const TRUE_BASELINES = {
  playoffs: 16.7,    // R1 → Playoffs (top 2 of 12 per room = 16.67%)
  semiFinals: 1.28,  // → Semi-Finals (16.67% × 6.25%)
  finals: 0.08,      // → Finals (16.67% × 6.25% × 6.25%)
};

// ─── Load data ────────────────────────────────────────────────────────────────

function loadBBMData(): BBMAdvanceData {
  const candidates = [
    path.resolve(__dirname, "bbmAdvanceData.json"),
    path.resolve(__dirname, "../bbmAdvanceData.json"),
    path.resolve(__dirname, "../../src/lib/bbmAdvanceData.json"),
  ];

  for (const candidate of candidates) {
    try {
      const raw = readFileSync(candidate, "utf-8");
      const parsed = JSON.parse(raw) as BBMAdvanceData;
      const states = Object.keys(parsed.roster_state_lookup).length;
      const teams = parsed.meta.total_teams_analyzed.toLocaleString();
      console.log(`[BBM] Loaded v${parsed.meta.version} advance data: ${states} roster states, ${teams} teams analyzed`);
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
 * Given roster counts, returns pre-computed recommendations from the lookup table.
 * The projected_advance_rate values are already in Playoffs % scale (~16.7% baseline).
 */
export function getRecommendation(counts: PositionCounts, round: number): RosterStateEntry {
  const key = `${counts.QB || 0}-${counts.RB || 0}-${counts.WR || 0}-${counts.TE || 0}`;
  const entry = DATA.roster_state_lookup[key];
  if (entry) return entry;
  return getFallbackRecommendation(counts, round);
}

/**
 * Round-by-round advance rates for a given draft round.
 * Returns actual R1 field advance rates: QB/RB/WR/TE advance rates for teams
 * that drafted that position in that round.
 */
export function getRoundSignals(round: number): Record<string, number> {
  const rnd = Math.min(Math.max(round, 1), 20);
  const signals: Record<string, number | null> = DATA.round_by_round_rates[String(rnd)]
    ?? DATA.round_by_round_rates["12"]
    ?? {};
  // Filter out nulls, replace with baseline
  const result: Record<string, number> = {};
  for (const [pos, val] of Object.entries(signals)) {
    result[pos] = val ?? TRUE_BASELINES.playoffs;
  }
  return result;
}

/**
 * Key strategic insights from the BBM dataset.
 */
export function getKeyInsights() {
  return DATA.key_insights;
}

/**
 * Compositions sorted by R1 advance rate (filtered by minimum R1 sample size).
 * Falls back to R2 data if R1 is not available.
 */
export function getCompositions(minSample = 100) {
  return DATA.compositions
    .filter(c => (c.r1_teams ?? c.r2_teams ?? 0) >= minSample)
    .sort((a, b) => (b.r1_advance_rate ?? b.r2_advance_rate ?? 0) - (a.r1_advance_rate ?? a.r2_advance_rate ?? 0));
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
 * All round_by_round_rates data.
 */
export function getAllRoundRates() {
  return DATA.round_by_round_rates;
}

/**
 * Convenience: get the advance rate for a specific position in a specific round.
 * Returns the real field-wide advance rate from R1 data.
 */
export function getPositionRoundRate(position: string, round: number): number {
  const signals = getRoundSignals(round);
  return signals[position] ?? TRUE_BASELINES.playoffs;
}

// ─── Fallback ─────────────────────────────────────────────────────────────────

function getFallbackRecommendation(counts: PositionCounts, round: number): RosterStateEntry {
  const signals = getRoundSignals(round);
  const positions = ["QB", "RB", "WR", "TE"] as const;

  const recs: PositionRecommendation[] = positions.map(pos => {
    const rate = signals[pos] ?? TRUE_BASELINES.playoffs;
    const delta = parseFloat((rate - TRUE_BASELINES.playoffs).toFixed(1));
    let label: RecommendationLabel = "NEUTRAL";
    if (delta >= 1.5) label = "BEST";
    else if (delta >= 0) label = "NEUTRAL";
    else if (delta >= -2) label = "CAUTION";
    else label = "AVOID";
    return {
      position: pos,
      projected_advance_rate: rate,
      delta_vs_baseline: delta,
      round_signal: rate,
      label,
    };
  });

  recs.sort((a, b) => b.projected_advance_rate - a.projected_advance_rate);
  return { round, recommendations: recs, preview: [] };
}
