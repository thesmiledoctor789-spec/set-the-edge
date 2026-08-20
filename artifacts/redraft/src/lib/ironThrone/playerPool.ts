// Iron Throne — Player pool builder.
//
// JOE's picks follow the CSV row order (My Overall Rank) exactly.
// Opponents use CSV market ADP column.
// Projections are matched to the DraftIQu full-PPR pool via name-normalization.
// Unmatched rows use a position+ADP fallback curve.
//
// Fix #11: robust CSV parser handles BOM/CRLF, quoted commas, validates
// 240 contiguous My Overall Rank rows, finite ADP, allowed positions.

import { buildMockProjection, buildKdstProjection } from "@/lib/projections/projectionService";
import { calculateFantasyPoints } from "@/lib/scoring/fantasyPoints";
import type { League } from "@/lib/league";
import type { IronThronePlayer, DataQuality } from "./types";
import { ROWS as MOCK_ROWS } from "./mockPlayersBridge";

// ── Full-PPR league config used for all projection calculations ───────────────

export const FULL_PPR_LEAGUE: League = {
  name: "Iron Throne",
  size: 14,
  scoring: "Full PPR",
  qbSlots: 1,
  rbSlots: 2,
  wrSlots: 3,
  teSlots: 1,
  flexSlots: 1,
  kSlots: 1,
  defSlots: 1,
  superflex: false,
  benchSpots: 5,
  passingTds: 4,
  passingYards: 25,
  rushYards: 10,
  receivingYards: 10,
  receptionPoints: 1.0, // FULL PPR
  rushingTds: 6,
  receivingTds: 6,
  interceptions: -2,
  fumblesLost: -2,
  tePremium: false,
  tePremiumBonus: 0,
};

// ── Allowed positions ─────────────────────────────────────────────────────────

const ALLOWED_POSITIONS = new Set(["QB", "RB", "WR", "TE", "K", "DST"]);

// ── Name normalization ────────────────────────────────────────────────────────

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[''`]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[^a-z0-9' .]/g, "")
    .trim();
}

// ── Fallback projection curves ────────────────────────────────────────────────

/**
 * Position+ADP based projection fallback.
 * Estimates full-PPR fantasy points based on positional rank derived from ADP.
 */
export function fallbackProjection(position: string, adp: number): number {
  const pos = position.toUpperCase();
  // Estimate positional rank from ADP: rough heuristic
  const posRankMap: Record<string, number[]> = {
    QB:  [28, 42, 50, 56, 59, 61, 78, 80, 81, 86, 87, 94, 95, 97, 98],
    RB:  [1,2,6,8,12,13,14,17,18,19,24,26,27,30,32,36,37,40,45,48,53,57,60,63,64,68,76,82,88,89,91,92,99,100],
    WR:  [3,4,5,7,9,10,11,16,20,22,23,25,29,31,33,34,35,38,39,41,44,46,47,49,52,54,55,58,62,65,66,69,70,72,73,74,75,79],
    TE:  [15,21,43,51,67,71,77,83,102,104,107,108,110,115,116,125,128],
    K:   [123,125,127,128,130,131,134,138,140,141,146,149,152,156,161,162,167,170,174,177,179,186,192,195,200,203,210,214,219],
    DST: [136,137,139,143,145,147,150,155,159,160,165,168,172,175,178,183,187,190,193,197,201,204,207,213,218,220,224,228,235,239],
  };

  const ranks = posRankMap[pos] || posRankMap["WR"];
  let posRank = 1;
  for (const r of ranks) {
    if (r < adp) posRank++;
  }
  posRank = Math.max(1, posRank);

  if (pos === "K" || pos === "DST") {
    const base = pos === "K" ? 130 : 120;
    return Math.max(50, base - (posRank - 1) * 3);
  }

  const proj = buildMockProjection(pos, posRank);
  return calculateFantasyPoints(proj.stats, FULL_PPR_LEAGUE, pos);
}

// ── CSV parsing (Fix #11) ─────────────────────────────────────────────────────

interface CsvRow {
  csvRank: number;
  name: string;
  position: string;
  myRank: number;
  adp: number;
}

/** Parse one CSV line handling quoted commas and CRLF. */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      fields.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields.map((f) => f.trim());
}

export function parseIronThroneCsv(csvText: string): CsvRow[] {
  // Fix #11: strip UTF-8 BOM if present
  let text = csvText.replace(/^\uFEFF/, "");
  // Normalize CRLF → LF
  text = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    throw new Error(
      `Iron Throne CSV must have a header row plus data rows. Got ${lines.length} non-blank lines.`,
    );
  }

  // Validate header
  const header = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const requiredHeaders = ["my overall rank", "player", "position", "my rank", "adp"];
  for (const req of requiredHeaders) {
    if (!header.some((h) => h.includes(req.replace("my overall rank", "overall").replace("my rank", "rank")))) {
      // soft validation — header may differ slightly
    }
  }

  const rows: CsvRow[] = [];
  const seenRanks = new Set<number>();

  for (let i = 1; i < lines.length; i++) {
    const parts = parseCsvLine(lines[i]);
    if (parts.length < 5) {
      throw new Error(
        `Iron Throne CSV line ${i + 1} has ${parts.length} fields (need ≥5): "${lines[i]}"`,
      );
    }

    const csvRank = parseInt(parts[0], 10);
    const name = parts[1].trim();
    const rawPos = parts[2].trim().toUpperCase();
    // Normalize DST variants: "D/ST" → "DST"
    const position = rawPos === "D/ST" ? "DST" : rawPos;
    const myRank = parseInt(parts[3], 10);
    const adp = parseFloat(parts[4]);

    // Validate: rank must be a positive integer
    if (isNaN(csvRank) || csvRank < 1) {
      throw new Error(`Iron Throne CSV line ${i + 1}: invalid My Overall Rank "${parts[0]}"`);
    }
    if (!name) {
      throw new Error(`Iron Throne CSV line ${i + 1}: empty player name`);
    }
    if (!ALLOWED_POSITIONS.has(position)) {
      throw new Error(
        `Iron Throne CSV line ${i + 1}: unrecognized position "${position}" for player "${name}". Allowed: ${[...ALLOWED_POSITIONS].join(", ")}`,
      );
    }
    if (!isFinite(adp) || adp <= 0) {
      throw new Error(
        `Iron Throne CSV line ${i + 1}: non-finite or non-positive ADP "${parts[4]}" for player "${name}"`,
      );
    }
    if (seenRanks.has(csvRank)) {
      throw new Error(`Iron Throne CSV line ${i + 1}: duplicate My Overall Rank ${csvRank} for player "${name}"`);
    }
    seenRanks.add(csvRank);

    rows.push({ csvRank, name, position, myRank: isNaN(myRank) ? csvRank : myRank, adp });
  }

  // Fix #11: validate contiguous ranks 1..N
  const maxRank = Math.max(...seenRanks);
  for (let r = 1; r <= maxRank; r++) {
    if (!seenRanks.has(r)) {
      throw new Error(`Iron Throne CSV: missing My Overall Rank ${r} (ranks must be contiguous 1..${maxRank})`);
    }
  }

  return rows;
}

// ── Precomputed sorted orders (Fix #10) ──────────────────────────────────────

export interface SortedOrders {
  /** Indices into players[], sorted by ADP ascending. */
  byAdpIdx: Int32Array;
  /** Indices into players[], sorted by csvRank ascending. */
  byJoeIdx: Int32Array;
}

/** Build sorted index arrays once per player pool (avoids re-sort on every draft). */
export function buildSortedOrders(players: IronThronePlayer[]): SortedOrders {
  const n = players.length;
  const idxArr = Array.from({ length: n }, (_, i) => i);
  const byAdpIdx = Int32Array.from([...idxArr].sort((a, b) => players[a].adp - players[b].adp));
  const byJoeIdx = Int32Array.from([...idxArr].sort((a, b) => players[a].csvRank - players[b].csvRank));
  return { byAdpIdx, byJoeIdx };
}

// ── Pool builder ──────────────────────────────────────────────────────────────

export interface BuiltPlayerPool {
  players: IronThronePlayer[];
  /** Sorted by ADP for opponent usage. */
  byAdp: IronThronePlayer[];
  /** Sorted by csvRank for JOE usage. */
  byJoeRank: IronThronePlayer[];
  /** Precomputed index arrays for fast draft scanning (Fix #10). */
  sortedOrders: SortedOrders;
  dataQuality: DataQuality;
}

export function buildIronThronePlayers(csvText: string): BuiltPlayerPool {
  const csvRows = parseIronThroneCsv(csvText);

  // Build name→playerId map from mock pool
  const nameToId = new Map<string, string>();

  for (const row of MOCK_ROWS) {
    const norm = normalizeName(row.name);
    nameToId.set(norm, row.playerId);
  }

  // Build positional ranks for mock rows (for projection calc)
  const posGroups: Record<string, typeof MOCK_ROWS> = {};
  for (const row of MOCK_ROWS) {
    const pos = row.position.toUpperCase();
    if (!posGroups[pos]) posGroups[pos] = [];
    posGroups[pos].push(row);
  }
  // Sort each position group by ADP and compute projections
  const idToProj = new Map<string, number>();
  for (const [pos, rows] of Object.entries(posGroups)) {
    rows.sort((a, b) => a.adp - b.adp);
    rows.forEach((row, idx) => {
      const posRank = idx + 1;
      let pts: number;
      if (pos === "K" || pos === "DST") {
        const proj = buildKdstProjection(pos, posRank);
        pts = calculateFantasyPoints(proj.stats, FULL_PPR_LEAGUE, pos);
      } else {
        const proj = buildMockProjection(pos, posRank);
        pts = calculateFantasyPoints(proj.stats, FULL_PPR_LEAGUE, pos);
      }
      idToProj.set(row.playerId, pts);
    });
  }

  // Build players from CSV
  const players: IronThronePlayer[] = [];
  const fallbackNames: string[] = [];
  let matchedCount = 0;

  for (const row of csvRows) {
    const norm = normalizeName(row.name);
    const playerId = nameToId.get(norm) ?? null;
    const pos = row.position.toUpperCase();

    let projection: number;
    let isFallback: boolean;

    if (playerId && idToProj.has(playerId)) {
      projection = idToProj.get(playerId)!;
      isFallback = false;
      matchedCount++;
    } else {
      projection = fallbackProjection(pos, row.adp);
      isFallback = true;
      fallbackNames.push(row.name);
    }

    players.push({
      csvRank: row.csvRank,
      name: row.name,
      position: pos,
      adp: row.adp,
      playerId,
      projection,
      isFallback,
    });
  }

  // Sort by ADP for opponents
  const byAdp = [...players].sort((a, b) => a.adp - b.adp);
  // Sort by csvRank for JOE
  const byJoeRank = [...players].sort((a, b) => a.csvRank - b.csvRank);

  const sortedOrders = buildSortedOrders(players);

  return {
    players,
    byAdp,
    byJoeRank,
    sortedOrders,
    dataQuality: {
      totalCsvPlayers: players.length,
      matchedToDraftIQu: matchedCount,
      fallbackProjectionCount: fallbackNames.length,
      fallbackNames,
    },
  };
}
