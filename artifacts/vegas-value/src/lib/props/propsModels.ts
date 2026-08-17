// Sportsbook player-props models — the fixed API CONTRACT for
// GET /api/player-props. Both the api-server and this client build against
// these types. Market keys are a string union but extensible.

/** Normalized market keys (extensible union). */
export const MARKET_KEYS = [
  "passYds",
  "passTds",
  "passInts",
  "passAtt",
  "passComp",
  "rushAtt",
  "rushYds",
  "rushTds",
  "receptions",
  "recTargets",
  "recYds",
  "recTds",
] as const;
export type MarketKey = (typeof MARKET_KEYS)[number];

/** Human labels for each market. */
export const MARKET_LABELS: Record<MarketKey, string> = {
  passYds: "Passing Yards",
  passTds: "Passing TDs",
  passInts: "Interceptions",
  passAtt: "Passing Attempts",
  passComp: "Completions",
  rushAtt: "Rushing Attempts",
  rushYds: "Rushing Yards",
  rushTds: "Rushing TDs",
  receptions: "Receptions",
  recTargets: "Targets",
  recYds: "Receiving Yards",
  recTds: "Receiving TDs",
};

export type PropSource = "sportsgameodds" | "odds_api" | "seed" | "admin_upload";

export interface BookLine {
  sportsbook: string;
  line: number;
  overOdds: number | null;
  underOdds: number | null;
  lastUpdated: string;
  source: PropSource;
}

export interface MarketConsensus {
  /** Median of book lines. */
  consensus: number;
  best: number;
  worst: number;
  bookCount: number;
  books: BookLine[];
}

export interface PropsPlayer {
  /** normalized-name|team|pos — matches makePlayerKey. */
  playerKey: string;
  name: string;
  position: string;
  nflTeam: string;
  markets: Partial<Record<MarketKey, MarketConsensus>>;
}

export type SourceMode = "live" | "seed" | "mixed";

/** Full response shape for GET /api/player-props. */
export interface PlayerPropsResponse {
  season: number;
  scope: "season";
  /** max fetched_at across rows, or null. */
  lastUpdated: string | null;
  sourceMode: SourceMode;
  staleAfterHours: number;
  players: PropsPlayer[];
  unmatchedCount: number;
}

/** Public-read shape for GET /api/player-props/status. */
export interface PlayerPropsStatus {
  lastUpdated: string | null;
  providerAvailable: boolean;
  providerNote: string;
  lastRefreshAttempt?: string | null;
  lastRefreshSuccess?: string | null;
  rowCount?: number;
  unmatched?: {
    rawName: string;
    sportsbook: string;
    market: string;
    reason: string;
  }[];
}
