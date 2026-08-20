// Deterministic PRNG for Iron Throne simulations.
// Uses a hash-derived mulberry32 stream so trial/pick/team produce independent
// reproducible sequences. Personal-vs-ADP paired runs share opponent randomness
// by using the same seed for non-JOE teams.

/**
 * Cheap 32-bit hash mix (FNV-inspired) — maps integer keys to a seed.
 * Deterministic: same inputs always produce the same output.
 */
export function hashInts(...vals: number[]): number {
  let h = 2166136261;
  for (const v of vals) {
    const lo = v & 0xffff;
    const hi = (v >>> 16) & 0xffff;
    h = Math.imul(h ^ lo, 16777619) >>> 0;
    h = Math.imul(h ^ hi, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Mulberry32 PRNG — fast, decent quality, fully deterministic.
 * Returns a function that produces [0, 1) floats.
 */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build a per-trial, per-pick, per-team PRNG.
 * `teamIdx` = 0..13. For JOE (teamIdx = draftSlot-1 for JOE's slot) the same
 * seed is used whether JOE is running personal or ADP mode — guaranteeing that
 * opponent randomness is identical across paired runs.
 *
 * The convention: teamIdx=0 is JOE (or whatever the JOE slot is). The callers
 * pass the OPPONENT team index (not JOE) for ADP behavior, and JOE's team
 * index for JOE. Since paired runs share everything except JOE's pick logic,
 * we just use the same trial/pick/team hash.
 */
export function buildPickPrng(globalSeed: number, trial: number, overallPick: number): () => number {
  const seed = hashInts(globalSeed, trial, overallPick);
  return mulberry32(seed);
}

/**
 * Build a per-trial top-level RNG for season/playoff uncertainty.
 * Used the same way in both personal and ADP runs so season outcomes
 * are correlated (paired variance reduction).
 */
export function buildTrialPrng(globalSeed: number, trial: number, phase: number): () => number {
  const seed = hashInts(globalSeed, trial, phase + 999999);
  return mulberry32(seed);
}

/**
 * Build a per-auction RNG (for the blind-bid module).
 */
export function buildAuctionPrng(globalSeed: number, auctionIdx: number): () => number {
  const seed = hashInts(globalSeed, auctionIdx, 7654321);
  return mulberry32(seed);
}

/** Weighted random pick: returns index into `weights` array. */
export function weightedPick(weights: number[], rng: () => number): number {
  let total = 0;
  for (const w of weights) total += w;
  let r = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r <= 0) return i;
  }
  return weights.length - 1;
}

/** Draw a Gaussian sample via Box-Muller (uses 2 rng draws). */
export function gaussianSample(mean: number, std: number, rng: () => number): number {
  const u1 = Math.max(1e-10, rng());
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + std * z;
}
