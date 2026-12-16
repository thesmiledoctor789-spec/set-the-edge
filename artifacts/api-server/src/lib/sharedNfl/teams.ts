/**
 * The suite's canonical NFL team codes. Providers disagree on a handful
 * (WAS/WSH, JAC/JAX, LA/LAR, LVR/LV …); everything in the shared layer is
 * normalized to these 32 codes so tools can join on team without their own map.
 */
export const NFL_TEAMS = [
  "ARI", "ATL", "BAL", "BUF", "CAR", "CHI", "CIN", "CLE", "DAL", "DEN", "DET", "GB",
  "HOU", "IND", "JAX", "KC", "LAC", "LAR", "LV", "MIA", "MIN", "NE", "NO", "NYG",
  "NYJ", "PHI", "PIT", "SEA", "SF", "TB", "TEN", "WSH",
] as const;
export type NflTeam = (typeof NFL_TEAMS)[number];

const ALIASES: Record<string, NflTeam> = {
  WAS: "WSH", JAC: "JAX", LA: "LAR", STL: "LAR", LVR: "LV", OAK: "LV", SD: "LAC",
  GNB: "GB", KAN: "KC", NWE: "NE", NOR: "NO", SFO: "SF", TAM: "TB", HST: "HOU",
  BLT: "BAL", CLV: "CLE", ARZ: "ARI",
};
const KNOWN = new Set<string>(NFL_TEAMS);

/** Canonical code for any provider's abbreviation, or null if it isn't an NFL team. */
export function canonicalTeam(value: string | null | undefined): NflTeam | null {
  if (!value) return null;
  const upper = value.trim().toUpperCase();
  if (KNOWN.has(upper)) return upper as NflTeam;
  return ALIASES[upper] ?? null;
}
