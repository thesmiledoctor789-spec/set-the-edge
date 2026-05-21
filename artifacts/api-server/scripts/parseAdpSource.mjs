// Parser for ADP source payloads. Exported as its own module so we can
// unit-test it against a checked-in fixture without making a network call.
//
// Supports two source formats today:
//
//   "fantasycalc" — the public FantasyCalc consensus values feed. An array
//   of { player: { name, position, maybeTeam }, overallRank, maybeAdp }.
//   Convenient (no auth) but not Underdog-specific; FantasyCalc also strips
//   generational suffixes (e.g. "James Cook" instead of "James Cook III").
//
//   "underdog" — Underdog Fantasy's own Best Ball ADP feed. Shape is
//   { players: [{ first_name, last_name, name_suffix?, position_id|position,
//                 team_name?|team_id?, adp }] } with `adp` either a string
//   or a number. Underdog's feed preserves generational suffixes via
//   `name_suffix`, which we re-join onto the display name so the UI
//   doesn't visually drift from prior snapshots.
//
// The two formats coexist so we can keep FantasyCalc as a no-auth fallback
// while letting an operator point `ADP_SOURCE_URL` + `ADP_SOURCE_FORMAT` at
// the real Underdog feed (which currently requires an authenticated session
// or a paid passthrough). Adding a new source = add a new normalizer here
// and a new `format` branch in update-adp.mjs.

const POSITION_WHITELIST = new Set(["QB", "RB", "WR", "TE"]);

/**
 * Normalize a FantasyCalc /values/current payload into the canonical
 * adp2025.json shape: { rank, name, position, team, adp }[].
 *
 * @param {unknown} raw  Parsed JSON from the source.
 * @param {{ limit?: number }} [opts]
 * @returns {Array<{rank:number,name:string,position:string,team:string|null,adp:number}>}
 */
export function normalizeFantasyCalc(raw, opts = {}) {
  if (!Array.isArray(raw)) {
    throw new Error("FantasyCalc payload was not an array");
  }
  const limit = opts.limit ?? 250;
  const out = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const player = row.player;
    if (!player || typeof player !== "object") continue;
    const name = typeof player.name === "string" ? player.name.trim() : null;
    const position = typeof player.position === "string" ? player.position.trim() : null;
    if (!name || !position || !POSITION_WHITELIST.has(position)) continue;
    const team = typeof player.maybeTeam === "string" && player.maybeTeam.trim().length > 0
      ? player.maybeTeam.trim()
      : null;
    const rank = typeof row.overallRank === "number" ? row.overallRank : null;
    if (rank === null || rank <= 0) continue;
    // Prefer the source's own ADP if present; otherwise fall back to rank.
    const adp = typeof row.maybeAdp === "number" && row.maybeAdp > 0
      ? Number(row.maybeAdp.toFixed(1))
      : rank;
    out.push({ rank, name, position, team, adp });
  }
  out.sort((a, b) => a.rank - b.rank);
  // Re-rank densely so ranks are 1..N with no gaps (the loader assumes this).
  for (let i = 0; i < out.length; i++) out[i].rank = i + 1;
  return out.slice(0, limit);
}

/**
 * Normalize an Underdog Fantasy Best Ball ADP payload into the canonical
 * adp2025.json shape.
 *
 * Expected upstream shape (Underdog's `/v1/...adp` style endpoint):
 *   { players: [{
 *       first_name, last_name,
 *       name_suffix?,                  // "Jr.", "III", etc — re-joined onto name
 *       position | position_id,        // "WR" / "RB" / "QB" / "TE"
 *       team_name? | team_id?,         // 2-3 letter team code
 *       adp                            // number or numeric string
 *   }] }
 *
 * Also tolerates a top-level array (some community mirrors strip the
 * wrapper object) and the `appearances` envelope Underdog uses for some
 * slate endpoints, where each row carries the player inline as `.player`.
 *
 * @param {unknown} raw  Parsed JSON from the source.
 * @param {{ limit?: number }} [opts]
 * @returns {Array<{rank:number,name:string,position:string,team:string|null,adp:number}>}
 */
export function normalizeUnderdog(raw, opts = {}) {
  const rows = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.players)
      ? raw.players
      : Array.isArray(raw?.appearances)
        ? raw.appearances
        : null;
  if (!rows) {
    throw new Error("Underdog payload missing players/appearances array");
  }
  const limit = opts.limit ?? 250;
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    // `appearances` entries nest the player under `.player`; flat shapes
    // already have the fields at the top level.
    const p = row.player && typeof row.player === "object" ? row.player : row;
    const first = typeof p.first_name === "string" ? p.first_name.trim() : "";
    const last = typeof p.last_name === "string" ? p.last_name.trim() : "";
    const suffix = typeof p.name_suffix === "string" ? p.name_suffix.trim() : "";
    // Preserve generational suffix in the display name (the whole point of
    // switching to Underdog as a source).
    const name = [first, last, suffix].filter(s => s.length > 0).join(" ").trim();
    if (!name) continue;
    const position = typeof p.position === "string"
      ? p.position.trim().toUpperCase()
      : typeof p.position_id === "string"
        ? p.position_id.trim().toUpperCase()
        : null;
    if (!position || !POSITION_WHITELIST.has(position)) continue;
    let team = null;
    if (typeof p.team_name === "string" && p.team_name.trim().length > 0) {
      team = p.team_name.trim();
    } else if (typeof p.team_id === "string" && p.team_id.trim().length > 0) {
      team = p.team_id.trim();
    }
    // ADP can arrive as either a number or a numeric string.
    const rawAdp = row.adp ?? p.adp;
    const adpNum = typeof rawAdp === "number"
      ? rawAdp
      : typeof rawAdp === "string" && rawAdp.trim().length > 0
        ? Number(rawAdp)
        : NaN;
    if (!Number.isFinite(adpNum) || adpNum <= 0) continue;
    out.push({
      // Provisional rank — re-ranked densely after sorting by adp below.
      rank: 0,
      name,
      position,
      team,
      adp: Number(adpNum.toFixed(1)),
    });
  }
  // Underdog rows are not guaranteed to arrive pre-sorted by ADP.
  out.sort((a, b) => a.adp - b.adp);
  for (let i = 0; i < out.length; i++) out[i].rank = i + 1;
  return out.slice(0, limit);
}

/**
 * Compute notable movers between two ADP snapshots. A "mover" is any player
 * whose rank changed by at least `threshold` picks, or who is new / dropped.
 *
 * @param {Array<{name:string,position:string,rank:number}>} previous
 * @param {Array<{name:string,position:string,rank:number}>} current
 * @param {{ threshold?: number }} [opts]
 */
export function computeMovers(previous, current, opts = {}) {
  const threshold = opts.threshold ?? 5;
  // Suffix-strip (Jr./Sr./II/III/IV/V) + lowercase so "James Cook" and
  // "James Cook III" collapse to the same key — different ADP sources are
  // inconsistent about generational suffixes and we don't want to flood the
  // mover report with phantom NEW/DROPPED pairs.
  const normKey = (p) => {
    const stripped = p.name.trim().replace(/\s+(Jr\.?|Sr\.?|I{2,3}|IV|V)$/i, "");
    return `${stripped.toLowerCase()}|${p.position}`;
  };
  const prevByName = new Map(previous.map(p => [normKey(p), p]));
  const curByName = new Map(current.map(p => [normKey(p), p]));
  const movers = [];
  for (const [key, cur] of curByName) {
    const prev = prevByName.get(key);
    if (!prev) {
      movers.push({ name: cur.name, position: cur.position, from: null, to: cur.rank, delta: null, kind: "new" });
      continue;
    }
    const delta = prev.rank - cur.rank; // positive = rose (lower rank number = earlier pick)
    if (Math.abs(delta) >= threshold) {
      movers.push({ name: cur.name, position: cur.position, from: prev.rank, to: cur.rank, delta, kind: delta > 0 ? "up" : "down" });
    }
  }
  for (const [key, prev] of prevByName) {
    if (!curByName.has(key)) {
      movers.push({ name: prev.name, position: prev.position, from: prev.rank, to: null, delta: null, kind: "dropped" });
    }
  }
  movers.sort((a, b) => {
    // Order: news/drops first, then biggest movers by |delta|.
    const aOrder = a.kind === "new" || a.kind === "dropped" ? 0 : 1;
    const bOrder = b.kind === "new" || b.kind === "dropped" ? 0 : 1;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0);
  });
  return movers;
}
