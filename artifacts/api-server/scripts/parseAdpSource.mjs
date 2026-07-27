// Parser for ADP source payloads. Exported as its own module so we can
// unit-test it against a checked-in fixture without making a network call.
//
// Supported source format:
//
//   "fantasycalc" — the public FantasyCalc consensus values feed. An array
//   of { player: { name, position, maybeTeam }, overallRank, maybeAdp }.
//   Convenient (no auth). Note FantasyCalc strips generational suffixes
//   (e.g. "James Cook" instead of "James Cook III").
//
// Adding a new source = add a new normalizer here and a new `format`
// branch in update-adp.mjs.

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
