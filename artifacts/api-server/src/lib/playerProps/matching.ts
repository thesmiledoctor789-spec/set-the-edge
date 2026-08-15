// Player-name normalization and matching against the canonical player list.
// Pure functions (no DB, no network) so they are unit-testable in isolation.

import { CANONICAL_PLAYERS, type CanonicalPlayer } from "./canonicalPlayers.js";

/**
 * Strip accents, punctuation, and common generational suffixes, then reduce a
 * name to lowercased letters only. Used both to build canonical keys and to
 * fuzzily compare book names.
 *
 * Examples:
 *   "Christian McCaffrey III" -> "christianmccaffrey"
 *   "Amon-Ra St. Brown"       -> "amonrastbrown"
 */
export function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents
    .toLowerCase()
    // Remove generational suffixes as whole words (jr, sr, ii, iii, iv, v).
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "")
    .replace(/[^a-z]/g, ""); // letters only
}

/** Normalize a team abbreviation for comparison (uppercase, letters only). */
export function normalizeTeam(team: string | null | undefined): string {
  return (team ?? "").toUpperCase().replace(/[^A-Z]/g, "");
}

/** Normalize a position for comparison (uppercase, letters only). */
export function normalizePosition(pos: string | null | undefined): string {
  return (pos ?? "").toUpperCase().replace(/[^A-Z]/g, "");
}

/**
 * The stable canonical key stored on every row and returned to the client:
 * `normalized-name|TEAM|POS` (lowercased letters-only name). When a row is
 * unmatched, callers build this from the raw name / best-effort team & pos so
 * the data is still keyed and never lost.
 */
export function buildPlayerKey(
  name: string,
  team: string | null | undefined,
  position: string | null | undefined,
): string {
  return `${normalizeName(name)}|${normalizeTeam(team)}|${normalizePosition(position)}`;
}

export interface MatchResult {
  matched: CanonicalPlayer | null;
  reason?: string; // populated when unmatched
}

// Precompute a lookup of canonical players by normalized name. A single
// normalized name can (rarely) map to multiple players (traded/duplicate
// names), so we keep a list per name and disambiguate by team/position.
const byNormName = new Map<string, CanonicalPlayer[]>();
for (const p of CANONICAL_PLAYERS) {
  const key = normalizeName(p.name);
  const list = byNormName.get(key);
  if (list) list.push(p);
  else byNormName.set(key, [p]);
}

// Also index by an initial-based key ("C. McCaffrey" -> firstInitial + last).
// Map "c|mccaffrey" style keys to candidate players.
function initialKey(name: string): string | null {
  // Detect "F. Last" or "F Last" shapes: single leading initial + surname.
  const m = /^\s*([a-z])\.?\s+([a-z][a-z\s.'-]+)\s*$/i.exec(name);
  if (!m) return null;
  const initial = m[1].toLowerCase();
  const last = normalizeName(m[2]);
  if (!last) return null;
  return `${initial}|${last}`;
}

const byInitial = new Map<string, CanonicalPlayer[]>();
for (const p of CANONICAL_PLAYERS) {
  const norm = normalizeName(p.name);
  // last "word" of the original name (letters only)
  const parts = p.name.split(/\s+/).filter(Boolean);
  const last = normalizeName(parts[parts.length - 1] ?? "");
  const first = norm.slice(0, 1);
  if (!last || !first) continue;
  const key = `${first}|${last}`;
  const list = byInitial.get(key);
  if (list) list.push(p);
  else byInitial.set(key, [p]);
}

/**
 * Match a raw sportsbook player row (name, and optionally team/position hints)
 * to a canonical player. Strategy:
 *   1. Exact normalized-name match (unique) -> match.
 *   2. Normalized-name match with multiple candidates -> disambiguate by
 *      team, then position.
 *   3. "F. Last" initial shape -> match by first initial + surname (unique or
 *      disambiguated by team/position).
 * Returns { matched: null, reason } when no confident match exists.
 */
export function matchPlayer(
  rawName: string,
  teamHint?: string | null,
  positionHint?: string | null,
): MatchResult {
  const norm = normalizeName(rawName);
  if (!norm) return { matched: null, reason: "empty name after normalization" };

  const team = normalizeTeam(teamHint);
  const pos = normalizePosition(positionHint);

  const disambiguate = (
    candidates: CanonicalPlayer[],
  ): CanonicalPlayer | null => {
    if (candidates.length === 1) return candidates[0];
    if (candidates.length === 0) return null;
    let pool = candidates;
    if (team) {
      const byTeam = pool.filter((c) => normalizeTeam(c.team) === team);
      if (byTeam.length === 1) return byTeam[0];
      if (byTeam.length > 1) pool = byTeam;
    }
    if (pos) {
      const byPos = pool.filter((c) => normalizePosition(c.position) === pos);
      if (byPos.length === 1) return byPos[0];
      if (byPos.length > 1) pool = byPos;
    }
    return null; // still ambiguous
  };

  // 1 & 2: full normalized name
  const exact = byNormName.get(norm);
  if (exact && exact.length > 0) {
    const chosen = disambiguate(exact);
    if (chosen) return { matched: chosen };
    return {
      matched: null,
      reason: `ambiguous name "${rawName}" (${exact.length} candidates)`,
    };
  }

  // 3: "F. Last" initial shape
  const ik = initialKey(rawName);
  if (ik) {
    const cands = byInitial.get(ik);
    if (cands && cands.length > 0) {
      const chosen = disambiguate(cands);
      if (chosen) return { matched: chosen };
      return {
        matched: null,
        reason: `ambiguous initial name "${rawName}" (${cands.length} candidates)`,
      };
    }
  }

  return { matched: null, reason: `no canonical match for "${rawName}"` };
}
