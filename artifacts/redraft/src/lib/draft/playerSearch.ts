// Pure player-search helper for Quick Pick.
//
// Supports several fast-typing match modes so a user can record an opponent
// pick in ~1 second without hunting the full Available Players table:
//   (a) name substring         — "mccaffrey", "bijan", "chase"
//   (b) initials of name tokens — "cmc" → Christian McCaffrey
//   (c) first-initial + last-name prefix — "cmcc" → Christian McCaffrey
//   (d) a tiny explicit alias map for popular nicknames
//
// Kept intentionally pure (no React, no state) so it is trivially unit-tested
// and reusable. It never mutates draft state.

/** Minimal shape the search needs — works for Player, PlayerSeed, etc. */
export interface SearchablePlayer {
  playerId: string;
  name: string;
  position: string;
  nflTeam: string;
  adp: number;
}

/** Explicit nickname → canonical-name-substring map for common cases where
 *  initials/prefix rules don't help. Keys are lowercased query strings.
 *
 *  DATA INTEGRITY: a wrong alias commits the WRONG player, so this map holds
 *  ONLY widely-recognized, unambiguous nicknames. Ambiguous initialisms that
 *  could resolve to several players (e.g. "jt", "cd") are deliberately
 *  omitted — they are safer handled by the initials rule against the live
 *  pool. Prefix-only nicknames ("amon", "ceedee") are omitted too because
 *  the substring rule already matches them. */
const ALIASES: Record<string, string> = {
  cmc: "christian mccaffrey",
  jjettas: "justin jefferson",
  arsb: "amon-ra st. brown",
};

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents
    .replace(/[.'`]/g, "") // drop punctuation that trips up typing
    .trim();
}

/** Name tokens (first, middle, last…) with punctuation stripped. */
function nameTokens(name: string): string[] {
  return normalize(name)
    .split(/[\s-]+/)
    .filter(Boolean);
}

/** First letter of each name token, e.g. "Christian McCaffrey" → "cm".
 *  McCaffrey also yields the internal capital, so we additionally fold in
 *  interior capitals ("McCaffrey" → m, c) to support "cmc". */
function initials(name: string): string {
  const tokens = name.split(/[\s-]+/).filter(Boolean);
  let out = "";
  for (const tok of tokens) {
    // First letter of the token.
    out += tok[0]?.toLowerCase() ?? "";
    // Interior capital letters (McCaffrey → c) so "cmc" works.
    for (let i = 1; i < tok.length; i++) {
      const ch = tok[i];
      if (ch >= "A" && ch <= "Z") out += ch.toLowerCase();
    }
  }
  return out;
}

/** Does the player match the query under any supported rule? */
export function matchesQuery(player: SearchablePlayer, rawQuery: string): boolean {
  const q = normalize(rawQuery);
  if (!q) return false;

  const name = normalize(player.name);

  // (a) substring on the full name.
  if (name.includes(q)) return true;

  const tokens = nameTokens(player.name);

  // (d) explicit alias map.
  const alias = ALIASES[q];
  if (alias && name.includes(normalize(alias))) return true;

  // (b) initials of name tokens (+ interior capitals): "cmc".
  if (q.length >= 2 && initials(player.name).includes(q)) return true;

  // (c) first-initial + last-name prefix: "cmcc" → C + McCaffrey.
  if (tokens.length >= 2 && q.length >= 2) {
    const first = tokens[0];
    const last = tokens[tokens.length - 1];
    if (q[0] === first[0] && last.startsWith(q.slice(1))) return true;
  }

  // Any single token starts with the query (last-name prefix "mccaf").
  if (tokens.some((t) => t.startsWith(q))) return true;

  return false;
}

/** Rank a match for ordering: lower is better. */
function score(player: SearchablePlayer, rawQuery: string): number {
  const q = normalize(rawQuery);
  const name = normalize(player.name);
  const tokens = nameTokens(player.name);
  // Exact name = best; then name-startsWith; then last-name startsWith;
  // then ADP as the tiebreaker so recognizable players surface first.
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  if (tokens.some((t) => t.startsWith(q))) return 2;
  return 3;
}

/** Search a pool, returning matches ordered best-first (ties broken by ADP). */
export function searchPlayers<T extends SearchablePlayer>(
  pool: readonly T[],
  rawQuery: string,
  limit = 8,
): T[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const matches = pool.filter((p) => matchesQuery(p, q));
  matches.sort((a, b) => {
    const s = score(a, q) - score(b, q);
    return s !== 0 ? s : a.adp - b.adp;
  });
  return matches.slice(0, limit);
}
