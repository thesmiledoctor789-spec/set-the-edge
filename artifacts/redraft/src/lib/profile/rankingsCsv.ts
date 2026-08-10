// CSV → ranking import (feature: bring-your-own rankings).
//
// A user drops a CSV of their personal rankings; this parser turns it into an
// ordered list of playerIds against the live player pool. It does NOT touch
// the scoring engines or invent a new rankings pathway — the caller feeds
// `orderedPlayerIds` into the existing profile ranking order (completeRanking +
// setRanking), so an import persists exactly like a manual drag-reorder.
//
// Matching mirrors AdminMarketData's approach:
//  - header-flexible: a name/player column is required; an optional rank column
//    (rank/rk/#/overall) re-sorts rows when present, else row order is used;
//    optional position/team columns disambiguate same-normalized-name players;
//    any extra columns are ignored.
//  - normalized-name matching (lowercase, letters only) against the base pool.
//  - an exact playerId is also accepted (id/playerid column, or a name/player
//    cell that is literally a known playerId).
//  - robust to a BOM, CRLF line endings, and quoted fields containing commas.
//  - duplicates keep their FIRST occurrence.

/** Minimal pool row this parser needs. */
export interface BasePlayerRow {
  playerId: string;
  name: string;
  position?: string;
  nflTeam?: string;
}

export interface RankingsCsvResult {
  /** Matched playerIds in imported order (deduped, first occurrence wins). */
  orderedPlayerIds: string[];
  /** Count of matched players (=== orderedPlayerIds.length). */
  matched: number;
  /** Raw name/id cells from rows that matched no pool player. */
  unmatched: string[];
}

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z]/g, "");
}

function normalizeToken(s: string): string {
  return s.trim().toLowerCase();
}

/** Parse one CSV line honoring double-quoted fields (commas + "" escapes). */
function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

const RANK_HEADERS = ["rank", "rk", "#", "overall", "ovr"];
const NAME_HEADERS = ["name", "player", "playername"];
const ID_HEADERS = ["playerid", "id"];
const POS_HEADERS = ["position", "pos"];
const TEAM_HEADERS = ["team", "nflteam", "tm"];

/**
 * Parse `rawCsv` against `basePlayers` into an ordered list of matched
 * playerIds. Header-flexible; see module docs. Never throws — malformed input
 * yields an empty result with the offending cells reported in `unmatched`.
 */
export function parseRankingsCsv(
  rawCsv: string,
  basePlayers: readonly BasePlayerRow[],
): RankingsCsvResult {
  const empty: RankingsCsvResult = {
    orderedPlayerIds: [],
    matched: 0,
    unmatched: [],
  };
  if (typeof rawCsv !== "string") return empty;

  // Strip BOM, split on CRLF/CR/LF, drop blank lines.
  const text = rawCsv.replace(/^\uFEFF/, "");
  const lines = text
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return empty;

  const header = parseCsvLine(lines[0]).map((h) => normalizeToken(h));
  const findCol = (candidates: readonly string[]) =>
    header.findIndex((h) => candidates.includes(h));

  const idCol = findCol(ID_HEADERS);
  const nameCol = findCol(NAME_HEADERS);
  // A required label column: prefer name, fall back to id.
  const labelCol = nameCol >= 0 ? nameCol : idCol;
  if (labelCol < 0) return empty;

  const rankCol = findCol(RANK_HEADERS);
  const posCol = findCol(POS_HEADERS);
  const teamCol = findCol(TEAM_HEADERS);

  // Lookups against the base pool.
  const byId = new Map(basePlayers.map((p) => [p.playerId, p]));
  // Normalized name → players (may collide; use pos/team to disambiguate).
  const byName = new Map<string, BasePlayerRow[]>();
  for (const p of basePlayers) {
    const key = normalizeName(p.name);
    const list = byName.get(key);
    if (list) list.push(p);
    else byName.set(key, [p]);
  }

  interface Row {
    order: number;
    rank: number | null;
    idCell: string;
    nameCell: string;
    posCell: string;
    teamCell: string;
    label: string;
  }

  const rows: Row[] = [];
  lines.slice(1).forEach((line, i) => {
    const cells = parseCsvLine(line);
    const at = (c: number) => (c >= 0 ? (cells[c] ?? "").trim() : "");
    const rankRaw = at(rankCol);
    const rank = rankCol >= 0 && rankRaw ? Number(rankRaw) : null;
    rows.push({
      order: i,
      rank: rank !== null && Number.isFinite(rank) ? rank : null,
      idCell: at(idCol),
      nameCell: at(nameCol),
      posCell: at(posCol),
      teamCell: at(teamCol),
      label: at(labelCol),
    });
  });

  // If a rank column exists, sort by it (rows without a numeric rank keep
  // their relative position at the end). Otherwise preserve row order.
  if (rankCol >= 0) {
    rows.sort((a, b) => {
      if (a.rank === null && b.rank === null) return a.order - b.order;
      if (a.rank === null) return 1;
      if (b.rank === null) return -1;
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.order - b.order;
    });
  }

  const orderedPlayerIds: string[] = [];
  const unmatched: string[] = [];
  const seen = new Set<string>();

  const resolve = (row: Row): BasePlayerRow | null => {
    // 1. Explicit playerId column, or a label cell that is literally an id.
    if (row.idCell && byId.has(row.idCell)) return byId.get(row.idCell)!;
    if (row.label && byId.has(row.label)) return byId.get(row.label)!;

    // 2. Normalized-name match, disambiguated by pos/team when needed.
    const nameSource = row.nameCell || row.label;
    const key = normalizeName(nameSource);
    if (!key) return null;
    const candidates = byName.get(key);
    if (!candidates || candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    const pos = normalizeToken(row.posCell);
    const team = normalizeToken(row.teamCell);
    const narrowed = candidates.filter((c) => {
      const okPos = !pos || normalizeToken(c.position ?? "") === pos;
      const okTeam = !team || normalizeToken(c.nflTeam ?? "") === team;
      return okPos && okTeam;
    });
    // Prefer the disambiguated hit; fall back to first candidate.
    return (narrowed[0] ?? candidates[0]) ?? null;
  };

  for (const row of rows) {
    const player = resolve(row);
    if (!player) {
      const cell = row.label || row.nameCell || row.idCell;
      unmatched.push(cell || `row ${row.order + 2}`);
      continue;
    }
    if (seen.has(player.playerId)) continue; // duplicate → keep first
    seen.add(player.playerId);
    orderedPlayerIds.push(player.playerId);
  }

  return {
    orderedPlayerIds,
    matched: orderedPlayerIds.length,
    unmatched,
  };
}
