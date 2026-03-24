/**
 * bbmData.js  —  Drop into your Replit project.
 * Import this module for all advance rate lookups.
 * 
 * Usage:
 *   import { getRecommendation, getPreview, getCompositions } from "./bbmData.js";
 * 
 *   // On each pick logged:
 *   const rec = getRecommendation({ QB: 0, RB: 1, WR: 0, TE: 0 }, 2);
 *   console.log(rec.recommendations[0]); // Best next pick
 */

// ----------------------------------------------------------------
// Load data — in Replit, host bbm_advance_rate_data.json as a 
// static asset, or import it directly if using a bundler.
// ----------------------------------------------------------------
let DATA = null;

export async function loadData(dataUrl = "/bbm_advance_rate_data.json") {
  if (DATA) return DATA;
  const res = await fetch(dataUrl);
  DATA = await res.json();
  console.log(`[BBM] Loaded: ${Object.keys(DATA.roster_state_lookup).length} roster states`);
  return DATA;
}

// ----------------------------------------------------------------
// Core lookup: given current roster counts + round, get full recs
// ----------------------------------------------------------------
export function getRecommendation(counts, round) {
  if (!DATA) throw new Error("Call loadData() first");
  
  const key = `${counts.QB || 0}-${counts.RB || 0}-${counts.WR || 0}-${counts.TE || 0}`;
  const entry = DATA.roster_state_lookup[key];
  
  if (!entry) {
    // Fallback: use round-by-round rates
    return getFallbackRecommendation(counts, round);
  }
  return entry;
}

// ----------------------------------------------------------------
// Get ideal draft preview for a given position choice
// ----------------------------------------------------------------
export function getPreview(counts, round) {
  const rec = getRecommendation(counts, round);
  return rec?.preview || [];
}

// ----------------------------------------------------------------
// Get all compositions sorted by advance rate
// ----------------------------------------------------------------
export function getCompositions(minSample = 100) {
  if (!DATA) throw new Error("Call loadData() first");
  return DATA.compositions.filter(c => c.sample_size >= minSample);
}

// ----------------------------------------------------------------
// Get position impact for current round
// ----------------------------------------------------------------
export function getRoundSignals(round) {
  if (!DATA) throw new Error("Call loadData() first");
  const rnd = Math.min(round, 12);
  return DATA.round_by_round_rates[rnd] || DATA.round_by_round_rates[12];
}

// ----------------------------------------------------------------
// Key strategic thresholds
// ----------------------------------------------------------------
export function getInsights() {
  if (!DATA) throw new Error("Call loadData() first");
  return DATA.key_insights;
}

// ----------------------------------------------------------------
// TE count analysis
// ----------------------------------------------------------------
export function getTECountData() {
  if (!DATA) throw new Error("Call loadData() first");
  return DATA.te_count_analysis;
}

// ----------------------------------------------------------------
// Fallback when exact roster state not found
// ----------------------------------------------------------------
function getFallbackRecommendation(counts, round) {
  const signals = getRoundSignals(round);
  const positions = ["QB", "RB", "WR", "TE"];
  const recs = positions.map(pos => ({
    position: pos,
    projected_advance_rate: signals[pos] || 25,
    delta_vs_baseline: (signals[pos] || 25) - 25,
    confidence: "LOW",
    label: pos === "WR" ? "BEST" : pos === "TE" ? "AVOID" : "NEUTRAL"
  }));
  recs.sort((a, b) => b.projected_advance_rate - a.projected_advance_rate);
  return { round, recommendations: recs, preview: [] };
}

// ----------------------------------------------------------------
// Helper: format roster counts to build string
// ----------------------------------------------------------------
export function buildString(counts) {
  return `${counts.QB || 0}-${counts.RB || 0}-${counts.WR || 0}-${counts.TE || 0}`;
}

// ----------------------------------------------------------------
// Helper: find closest known composition
// ----------------------------------------------------------------
export function closestComposition(counts) {
  if (!DATA) throw new Error("Call loadData() first");
  const positions = ["QB", "RB", "WR", "TE"];
  let best = null, bestDiff = Infinity;
  for (const comp of DATA.compositions) {
    const diff = positions.reduce((s, p) => s + Math.abs(comp[p] - (counts[p] || 0)), 0);
    if (diff < bestDiff) { bestDiff = diff; best = comp; }
  }
  return best;
}
