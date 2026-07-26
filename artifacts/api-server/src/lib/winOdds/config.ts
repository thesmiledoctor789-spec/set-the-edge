// Configuration for the season win-total odds pipeline.
//
// To add another sportsbook later (ESPN BET, Caesars, Fanatics, ...), add an
// entry to SPORTSBOOKS below. `key` is The Odds API bookmaker key
// (https://the-odds-api.com/sports-odds-data/bookmaker-apis.html) and `title`
// is the display name stored in the database and returned by the API.

export interface SportsbookConfig {
  key: string; // The Odds API bookmaker key
  title: string; // display name, e.g. "DraftKings"
}

export const SPORTSBOOKS: SportsbookConfig[] = [
  { key: "draftkings", title: "DraftKings" },
  { key: "betmgm", title: "BetMGM" },
  { key: "bet365", title: "bet365" },
  // { key: "fanduel", title: "FanDuel" },
  // { key: "espnbet", title: "ESPN BET" },
  // { key: "williamhill_us", title: "Caesars" },
  // { key: "fanatics", title: "Fanatics" },
];

export const ODDS_API_BASE_URL = "https://api.the-odds-api.com/v4";

// Sport key for NFL season win totals: The Odds API exposes futures markets
// under dedicated seasonal sport keys, so we auto-discover a matching key at
// refresh time (see oddsApiClient.ts). Set the ODDS_API_SPORT_KEY env var to
// override discovery.

export const REFRESH_INTERVAL_MS = 60 * 60 * 1000; // 1 hour
