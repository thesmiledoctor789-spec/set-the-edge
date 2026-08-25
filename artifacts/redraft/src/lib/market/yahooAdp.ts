import yahooCsv from "@assets/FantasyPros_2026_Overall_ADP_Rankings_(2)_1787684705123.csv?raw";
import type { PlayerSeed } from "@/lib/draft/models";
import type { AdpDataset, AdpEntry } from "./marketModels";

export interface YahooAdpRow {
  rank: number;
  name: string;
  position: string;
  nflTeam: string | null;
  yahooAdp: number | null;
}

export interface YahooAdpImportReport {
  rowCount: number;
  matchedCount: number;
  missingYahooAdp: string[];
  unmatchedCanonicalPlayers: Array<{
    playerId: string;
    name: string;
    nflTeam: string;
  }>;
  unmatchedPlayers: string[];
  ambiguousPlayers: string[];
}

export interface YahooAdpResolution {
  dataset: AdpDataset;
  report: YahooAdpImportReport;
}

const TEAM_ALIASES: Record<string, string> = {
  "49ers": "SF",
  bears: "CHI",
  bengals: "CIN",
  bills: "BUF",
  broncos: "DEN",
  browns: "CLE",
  buccaneers: "TB",
  cardinals: "ARI",
  chargers: "LAC",
  chiefs: "KC",
  colts: "IND",
  commanders: "WAS",
  cowboys: "DAL",
  eagles: "PHI",
  falcons: "ATL",
  giants: "NYG",
  jaguars: "JAX",
  jets: "NYJ",
  lions: "DET",
  packers: "GB",
  panthers: "CAR",
  patriots: "NE",
  raiders: "LV",
  rams: "LAR",
  ravens: "BAL",
  saints: "NO",
  seahawks: "SEA",
  steelers: "PIT",
  texans: "HOU",
  titans: "TEN",
  vikings: "MIN",
  dolphins: "MIA",
};

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/d\/st|dst|defense|defence|d\/s|d\/t/g, "")
    .replace(/\b(jr|sr|ii|iii|iv)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function csvPlayerName(value: string): { name: string; nflTeam: string | null } {
  const withoutBye = value.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const suffix = withoutBye.match(/\s+([A-Z]{2,3})$/)?.[1] ?? null;
  // FantasyPros defense names end in the position token "DST", not a team
  // abbreviation. Keep it in the name so normalize() and csvTeamCode() can
  // resolve "Denver Broncos DST" to the canonical Broncos D/ST row.
  const teamCode =
    suffix && suffix !== "DST" && suffix !== "DEF" ? suffix : null;
  return {
    name: (teamCode
      ? withoutBye.slice(0, withoutBye.length - teamCode.length)
      : withoutBye
    ).trim(),
    nflTeam: teamCode,
  };
}

function csvTeamCode(name: string): string | null {
  const words = normalize(name).split(/(?=[a-z])/);
  const nickname = Object.keys(TEAM_ALIASES).find((team) =>
    normalize(name).includes(normalize(team)),
  );
  return nickname ? TEAM_ALIASES[nickname] : words.length > 0 ? null : null;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

export function parseYahooAdpCsv(csv: string = yahooCsv): YahooAdpRow[] {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  const header = parseCsvLine(lines.shift() ?? "").map((cell) => cell.toLowerCase());
  const rankIndex = header.indexOf("rank");
  const playerIndex = header.indexOf("player (bye)");
  const posIndex = header.indexOf("pos");
  const yahooIndex = header.indexOf("yahoo");
  if ([rankIndex, playerIndex, posIndex, yahooIndex].some((index) => index < 0)) {
    throw new Error("Yahoo ADP CSV must include Rank, Player (Bye), POS, and Yahoo columns.");
  }

  return lines.flatMap((line) => {
    const cells = parseCsvLine(line);
    const rank = Number(cells[rankIndex]);
    if (!Number.isInteger(rank) || rank < 1) return [];
    const parsed = csvPlayerName(cells[playerIndex] ?? "");
    const yahooText = (cells[yahooIndex] ?? "").trim();
    const yahooAdp = yahooText === "" ? null : Number(yahooText);
    return [{
      rank,
      name: parsed.name,
      position: (cells[posIndex] ?? "").replace(/\d+$/, "").toUpperCase(),
      nflTeam: parsed.nflTeam ?? csvTeamCode(parsed.name),
      yahooAdp: Number.isFinite(yahooAdp) ? yahooAdp : null,
    }];
  });
}

function candidatesForRow(
  row: YahooAdpRow,
  players: readonly Pick<PlayerSeed, "playerId" | "name" | "position" | "nflTeam">[],
): typeof players {
  const nameKey = normalize(row.name);
  const byName = players.filter((player) => normalize(player.name) === nameKey);
  if (byName.length > 0) return byName;
  if (!row.position.startsWith("DST")) return [];
  return players.filter(
    (player) =>
      player.position.toUpperCase() === "DST" &&
      player.nflTeam === row.nflTeam,
  );
}

export function resolveYahooAdp(
  players: readonly Pick<PlayerSeed, "playerId" | "name" | "position" | "nflTeam">[],
  csv: string = yahooCsv,
): YahooAdpResolution {
  const rows = parseYahooAdpCsv(csv);
  const entries: AdpEntry[] = [];
  const missingYahooAdp: string[] = [];
  const unmatchedPlayers: string[] = [];
  const ambiguousPlayers: string[] = [];
  const usedIds = new Set<string>();
  const recognizedIds = new Set<string>();

  for (const row of rows) {
    const candidates = candidatesForRow(row, players);
    if (candidates.length === 0) {
      unmatchedPlayers.push(`${row.rank}. ${row.name}`);
      continue;
    }
    if (candidates.length > 1) {
      ambiguousPlayers.push(`${row.rank}. ${row.name}`);
      continue;
    }
    const player = candidates[0];
    recognizedIds.add(player.playerId);
    if (row.yahooAdp === null) {
      missingYahooAdp.push(`${row.rank}. ${row.name}`);
      continue;
    }
    if (usedIds.has(player.playerId)) {
      ambiguousPlayers.push(`${row.rank}. ${row.name} (duplicate canonical player)`);
      continue;
    }
    usedIds.add(player.playerId);
    entries.push({ playerId: player.playerId, name: player.name, adp: row.yahooAdp });
  }
  const unmatchedCanonicalPlayers = players
    .filter((player) => !recognizedIds.has(player.playerId))
    .map((player) => ({
      playerId: player.playerId,
      name: player.name,
      nflTeam: player.nflTeam,
    }));

  return {
    dataset: {
      kind: "adp",
      providerId: "yahoo",
      format: "Full PPR",
      lastUpdated: "2026-08-25",
      entries: entries.sort((a, b) => a.adp - b.adp),
    },
    report: {
      rowCount: rows.length,
      matchedCount: entries.length,
      missingYahooAdp,
      unmatchedCanonicalPlayers,
      unmatchedPlayers,
      ambiguousPlayers,
    },
  };
}

export function yahooAdpByPlayerId(
  players: readonly Pick<PlayerSeed, "playerId" | "name" | "position" | "nflTeam">[],
): YahooAdpResolution {
  return resolveYahooAdp(players);
}