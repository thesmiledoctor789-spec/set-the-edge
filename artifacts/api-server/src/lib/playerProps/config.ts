// Configuration for the season-long player-props pipeline.
//
// Sportsbooks are declared here (The Odds API bookmaker key + display title),
// mirroring the Season Predictor's winOdds config style — same provider (The
// Odds API), same bookmaker-key filter passed on every fetch. Player props
// INCLUDE FanDuel (winOdds keeps it commented out); FanDuel stays registered
// and is surfaced as "unavailable" until it exposes season markets — we never
// fabricate data for it.
//
// Normalized market keys are the fixed public contract shared with the client.

export interface SportsbookConfig {
  key: string; // The Odds API bookmaker key
  title: string; // display name, e.g. "DraftKings"
}

export const SPORTSBOOKS: SportsbookConfig[] = [
  { key: "draftkings", title: "DraftKings" },
  { key: "betmgm", title: "BetMGM" },
  { key: "bet365", title: "bet365" },
  { key: "fanduel", title: "FanDuel" },
];

export const ODDS_API_BASE_URL = "https://api.the-odds-api.com/v4";

// Daily refresh (season-long lines move slowly; don't burn quota).
export const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

// The season this pipeline serves.
export const SEASON = 2026;

// Public contract: consumers treat rows older than this as stale.
export const STALE_AFTER_HOURS = 36;

// Normalized market keys (string union, extensible). Every provider/upload
// market is normalized to one of these before it is stored.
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

const MARKET_KEY_SET = new Set<string>(MARKET_KEYS);

export function isMarketKey(v: string): v is MarketKey {
  return MARKET_KEY_SET.has(v);
}

/**
 * Map raw market identifiers (The Odds API market keys, common aliases, and
 * loose human labels) to a normalized MarketKey. Returns null when the raw
 * market isn't one we model.
 */
export function normalizeMarketKey(raw: string): MarketKey | null {
  const cleaned = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");

  // Direct match against our own normalized keys (case-insensitive).
  for (const k of MARKET_KEYS) {
    if (k.toLowerCase() === cleaned) return k;
  }

  const aliases: Record<string, MarketKey> = {
    // Passing yards
    passingyards: "passYds",
    passyards: "passYds",
    playerpassyds: "passYds",
    playerpassingyards: "passYds",
    passyds: "passYds",
    // Passing TDs
    passingtds: "passTds",
    passingtouchdowns: "passTds",
    playerpasstds: "passTds",
    passtds: "passTds",
    passtd: "passTds",
    // Interceptions
    interceptions: "passInts",
    passinginterceptions: "passInts",
    playerpassinterceptions: "passInts",
    ints: "passInts",
    passints: "passInts",
    // Pass attempts
    passingattempts: "passAtt",
    playerpassattempts: "passAtt",
    passattempts: "passAtt",
    passatt: "passAtt",
    // Completions
    passingcompletions: "passComp",
    playerpasscompletions: "passComp",
    completions: "passComp",
    passcomp: "passComp",
    passcompletions: "passComp",
    // Rush attempts / carries
    rushingattempts: "rushAtt",
    playerrushattempts: "rushAtt",
    carries: "rushAtt",
    rushattempts: "rushAtt",
    rushatt: "rushAtt",
    // Rushing yards
    rushingyards: "rushYds",
    playerrushyds: "rushYds",
    rushyards: "rushYds",
    rushyds: "rushYds",
    // Rushing TDs
    rushingtds: "rushTds",
    rushingtouchdowns: "rushTds",
    playerrushtds: "rushTds",
    rushtds: "rushTds",
    rushtd: "rushTds",
    // Receptions
    playerreceptions: "receptions",
    recs: "receptions",
    catches: "receptions",
    // Targets
    playerreceptiontargets: "recTargets",
    targets: "recTargets",
    receptiontargets: "recTargets",
    rectargets: "recTargets",
    // Receiving yards
    receivingyards: "recYds",
    playerreceptionyds: "recYds",
    recyards: "recYds",
    recyds: "recYds",
    // Receiving TDs
    receivingtds: "recTds",
    receivingtouchdowns: "recTds",
    playerreceptiontds: "recTds",
    rectds: "recTds",
    rectd: "recTds",
  };

  return aliases[cleaned] ?? null;
}
