// Canonical team-level bye weeks. A player's bye is a property of their NFL
// team, never of the player — so it must be derived from the team, and any
// per-player bye value in the raw pool is a placeholder that must not be
// trusted.
//
// Source: foxsports.com "2026 NFL bye weeks" (published Aug 10, 2026).
// NOTE: Week 12 has NO byes in 2026 — no team maps to 12.
//
// Keys are the exact nflTeam abbreviations used by the player pool
// (mockPlayers.ts): note JAC (not JAX) and WAS (not WSH).
export const TEAM_BYE_WEEKS_2026: Record<string, number> = {
  ARI: 14,
  ATL: 11,
  BAL: 13,
  BUF: 7,
  CAR: 5,
  CHI: 10,
  CIN: 6,
  CLE: 11,
  DAL: 14,
  DEN: 10,
  DET: 6,
  GB: 11,
  HOU: 8,
  IND: 13,
  JAC: 7, // Jacksonville (a.k.a. JAX)
  KC: 5,
  LV: 13,
  LAC: 7,
  LAR: 11,
  MIA: 6,
  MIN: 6,
  NE: 11,
  NO: 8,
  NYG: 8,
  NYJ: 13,
  PHI: 10,
  PIT: 9,
  SF: 8,
  SEA: 11,
  TB: 10,
  TEN: 9,
  WAS: 7, // Washington (a.k.a. WSH)
};

// Common abbreviation variants normalized to the pool's canonical keys, so a
// team-derived lookup still resolves if an upstream source uses a variant.
const TEAM_ALIASES: Record<string, string> = {
  JAX: "JAC",
  WSH: "WAS",
};

/**
 * Resolve the canonical bye week for an NFL team abbreviation. Unknown teams
 * (including the empty-string free-agent marker) resolve to 0 — a normal
 * "no bye" sentinel, not an error.
 */
export function byeWeekForTeam(nflTeam: string): number {
  const key = TEAM_ALIASES[nflTeam] ?? nflTeam;
  return TEAM_BYE_WEEKS_2026[key] ?? 0;
}
