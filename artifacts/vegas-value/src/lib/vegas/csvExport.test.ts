import { describe, expect, it } from "vitest";
import { buildRankingsCsv, CSV_HEADERS } from "@/lib/vegas/csvExport";
import type { BoardPlayer } from "@/lib/vegas/board";
import { EMPTY_PROJECTION_STATS } from "@/lib/scoring/types";

// ── Copy of Redraft's parseRankingsCsv (rankingsCsv.ts) ────────────────────
// This is a verbatim copy of the importer's matching rules so we can assert
// the exported header + rows import cleanly into Redraft Assistant. If Redraft
// changes its parser, update this copy and the test catches drift.
interface BasePlayerRow {
  playerId: string;
  name: string;
  position?: string;
  nflTeam?: string;
}
function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z]/g, "");
}
function normalizeToken(s: string): string {
  return s.trim().toLowerCase();
}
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
        } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      cells.push(cur);
      cur = "";
    } else cur += ch;
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}
const RANK_HEADERS = ["rank", "rk", "#", "overall", "ovr"];
const NAME_HEADERS = ["name", "player", "playername"];
const ID_HEADERS = ["playerid", "id"];
const POS_HEADERS = ["position", "pos"];
const TEAM_HEADERS = ["team", "nflteam", "tm"];
function parseRankingsCsv(rawCsv: string, basePlayers: readonly BasePlayerRow[]) {
  const empty = { orderedPlayerIds: [] as string[], matched: 0, unmatched: [] as string[] };
  if (typeof rawCsv !== "string") return empty;
  const text = rawCsv.replace(/^\uFEFF/, "");
  const lines = text.split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return empty;
  const header = parseCsvLine(lines[0]).map((h) => normalizeToken(h));
  const findCol = (c: readonly string[]) => header.findIndex((h) => c.includes(h));
  const idCol = findCol(ID_HEADERS);
  const nameCol = findCol(NAME_HEADERS);
  const labelCol = nameCol >= 0 ? nameCol : idCol;
  if (labelCol < 0) return empty;
  const rankCol = findCol(RANK_HEADERS);
  const posCol = findCol(POS_HEADERS);
  const teamCol = findCol(TEAM_HEADERS);
  const byId = new Map(basePlayers.map((p) => [p.playerId, p]));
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
    if (row.idCell && byId.has(row.idCell)) return byId.get(row.idCell)!;
    if (row.label && byId.has(row.label)) return byId.get(row.label)!;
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
    return (narrowed[0] ?? candidates[0]) ?? null;
  };
  for (const row of rows) {
    const player = resolve(row);
    if (!player) {
      const cell = row.label || row.nameCell || row.idCell;
      unmatched.push(cell || `row ${row.order + 2}`);
      continue;
    }
    if (seen.has(player.playerId)) continue;
    seen.add(player.playerId);
    orderedPlayerIds.push(player.playerId);
  }
  return { orderedPlayerIds, matched: orderedPlayerIds.length, unmatched };
}
// ── end copy ────────────────────────────────────────────────────────────────

function boardPlayer(
  name: string,
  position: string,
  nflTeam: string,
  overallRank: number,
  positionRank: number,
): BoardPlayer {
  return {
    playerKey: `${name}|${nflTeam}|${position}`,
    name,
    position,
    nflTeam,
    stats: EMPTY_PROJECTION_STATS,
    statSources: {} as BoardPlayer["statSources"],
    fantasyPoints: 250 - overallRank,
    coverage: { vegasStatCount: 3, fallbackStatCount: 2 },
    vor: 100 - overallRank,
    replacementBaseline: 0,
    overallRank,
    positionRank,
    draftValueOverallRank: overallRank,
    draftValuePositionRank: positionRank,
    comparisons: {
      sleeper: {
        platformPositionRank: positionRank + 1,
        platformOverallRank: overallRank + 1,
        platformAdp: overallRank * 2,
        difference: -1,
        absDifference: 1,
        percentileDifference: null,
        overallDifference: -1,
        direction: "value",
        tier: "minimal",
      },
    },
  };
}

describe("csvExport - header + Redraft import compatibility", () => {
  const board: BoardPlayer[] = [
    boardPlayer("Bijan Robinson", "RB", "ATL", 1, 1),
    boardPlayer("Ja'Marr Chase", "WR", "CIN", 2, 1),
    boardPlayer("Josh Allen", "QB", "BUF", 3, 1),
  ];

  it("exports the exact contract header", () => {
    const csv = buildRankingsCsv(board, "sleeper");
    const header = csv.split("\n")[0];
    expect(header).toBe(CSV_HEADERS.join(","));
    expect(header.startsWith("rank,name,position,team,")).toBe(true);
  });

  it("imports cleanly into Redraft's parseRankingsCsv (rank order preserved)", () => {
    const csv = buildRankingsCsv(board, "sleeper");
    const basePlayers: BasePlayerRow[] = [
      { playerId: "p1", name: "Bijan Robinson", position: "RB", nflTeam: "ATL" },
      { playerId: "p2", name: "Ja'Marr Chase", position: "WR", nflTeam: "CIN" },
      { playerId: "p3", name: "Josh Allen", position: "QB", nflTeam: "BUF" },
    ];
    const result = parseRankingsCsv(csv, basePlayers);
    expect(result.matched).toBe(3);
    expect(result.unmatched).toEqual([]);
    // Rank order 1,2,3 → p1, p2, p3.
    expect(result.orderedPlayerIds).toEqual(["p1", "p2", "p3"]);
  });

  it("quotes fields containing commas/quotes safely", () => {
    const tricky = [boardPlayer('Odd, "Name"', "WR", "XX", 1, 1)];
    const csv = buildRankingsCsv(tricky, "sleeper");
    expect(csv).toContain('"Odd, ""Name"""');
  });
});
