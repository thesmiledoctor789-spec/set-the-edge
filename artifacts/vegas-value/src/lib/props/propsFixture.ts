// Client-side sportsbook-props fixture. Used by tests and as a graceful
// fallback sample while the live api-server feed is being built. Player keys
// match the base pool (makePlayerKey). Marked sourceMode "seed" so the UI can
// honestly badge it as sample data.
import { makePlayerKey } from "@/lib/market/marketModels";
import type {
  BookLine,
  MarketConsensus,
  MarketKey,
  PlayerPropsResponse,
  PropsPlayer,
} from "@/lib/props/propsModels";

function book(
  sportsbook: string,
  line: number,
  overOdds: number | null = -110,
  underOdds: number | null = -110,
): BookLine {
  return {
    sportsbook,
    line,
    overOdds,
    underOdds,
    lastUpdated: "2026-08-01T12:00:00.000Z",
    source: "seed",
  };
}

/** Build a MarketConsensus from a set of book lines (median consensus). */
export function buildConsensus(books: BookLine[]): MarketConsensus {
  const lines = books.map((b) => b.line).sort((a, b) => a - b);
  const mid = Math.floor(lines.length / 2);
  const consensus =
    lines.length % 2 === 0 ? (lines[mid - 1] + lines[mid]) / 2 : lines[mid];
  return {
    consensus,
    best: Math.max(...lines),
    worst: Math.min(...lines),
    bookCount: books.length,
    books,
  };
}

function markets(
  entries: Partial<Record<MarketKey, BookLine[]>>,
): PropsPlayer["markets"] {
  const out: PropsPlayer["markets"] = {};
  for (const [key, books] of Object.entries(entries) as [
    MarketKey,
    BookLine[],
  ][]) {
    out[key] = buildConsensus(books);
  }
  return out;
}

function player(
  name: string,
  nflTeam: string,
  position: string,
  markets_: PropsPlayer["markets"],
): PropsPlayer {
  return {
    playerKey: makePlayerKey(name, nflTeam, position),
    name,
    position,
    nflTeam,
    markets: markets_,
  };
}

/** A small but realistic sample of season-long props for 2026. */
export const FIXTURE_PLAYERS: PropsPlayer[] = [
  player("Bijan Robinson", "ATL", "RB", markets({
    rushYds: [book("DraftKings", 1275.5), book("FanDuel", 1250.5), book("BetMGM", 1260.5)],
    rushTds: [book("DraftKings", 10.5), book("FanDuel", 11.5)],
    receptions: [book("DraftKings", 58.5), book("FanDuel", 60.5)],
    recYds: [book("DraftKings", 460.5)],
    // rushAtt intentionally missing → platform fallback exercised.
  })),
  player("Jahmyr Gibbs", "DET", "RB", markets({
    rushYds: [book("DraftKings", 1180.5), book("FanDuel", 1150.5)],
    rushTds: [book("DraftKings", 9.5), book("FanDuel", 10.5)],
    receptions: [book("DraftKings", 52.5)],
    recYds: [book("DraftKings", 420.5)],
  })),
  player("Christian McCaffrey", "SF", "RB", markets({
    rushYds: [book("DraftKings", 1050.5), book("FanDuel", 1080.5)],
    rushTds: [book("DraftKings", 8.5)],
    receptions: [book("DraftKings", 68.5), book("FanDuel", 70.5)],
    recYds: [book("DraftKings", 540.5)],
  })),
  player("Jonathan Taylor", "IND", "RB", markets({
    rushYds: [book("DraftKings", 1220.5), book("FanDuel", 1240.5)],
    rushTds: [book("DraftKings", 11.5), book("FanDuel", 12.5)],
    receptions: [book("DraftKings", 34.5)],
    recYds: [book("DraftKings", 260.5)],
  })),
  player("James Cook III", "BUF", "RB", markets({
    rushYds: [book("DraftKings", 980.5), book("FanDuel", 1010.5)],
    rushTds: [book("DraftKings", 8.5)],
    receptions: [book("DraftKings", 40.5)],
    recYds: [book("DraftKings", 320.5)],
  })),
  player("Ja'Marr Chase", "CIN", "WR", markets({
    recYds: [book("DraftKings", 1425.5), book("FanDuel", 1450.5), book("BetMGM", 1400.5)],
    recTds: [book("DraftKings", 10.5), book("FanDuel", 11.5)],
    receptions: [book("DraftKings", 100.5), book("FanDuel", 104.5)],
  })),
  player("Josh Allen", "BUF", "QB", markets({
    passYds: [book("DraftKings", 4100.5), book("FanDuel", 4050.5)],
    passTds: [book("DraftKings", 33.5), book("FanDuel", 34.5)],
    passInts: [book("DraftKings", 12.5)],
    rushYds: [book("DraftKings", 480.5), book("FanDuel", 520.5)],
    rushTds: [book("DraftKings", 6.5)],
  })),
  player("Trey McBride", "ARI", "TE", markets({
    recYds: [book("DraftKings", 950.5), book("FanDuel", 980.5)],
    recTds: [book("DraftKings", 6.5)],
    receptions: [book("DraftKings", 88.5), book("FanDuel", 92.5)],
  })),
];

/** Full fixture response object. */
export const FIXTURE_RESPONSE: PlayerPropsResponse = {
  season: 2026,
  scope: "season",
  lastUpdated: "2026-08-01T12:00:00.000Z",
  sourceMode: "seed",
  staleAfterHours: 36,
  players: FIXTURE_PLAYERS,
  unmatchedCount: 0,
};
