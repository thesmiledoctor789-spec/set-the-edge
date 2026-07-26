// Thin server-side client for The Odds API (https://the-odds-api.com).
// The API key is read from the ODDS_API_KEY environment variable and is
// never exposed to the client.

import { logger } from "../logger.js";
import { ODDS_API_BASE_URL, SPORTSBOOKS } from "./config.js";

export interface OddsApiOutcome {
  name: string; // "Over" | "Under" (or team-qualified names for some futures)
  description?: string; // sometimes carries the team name
  price: number; // American odds when oddsFormat=american
  point?: number; // the win-total line, e.g. 10.5
}

export interface OddsApiMarket {
  key: string;
  last_update: string;
  outcomes: OddsApiOutcome[];
}

export interface OddsApiBookmaker {
  key: string;
  title: string;
  last_update: string;
  markets: OddsApiMarket[];
}

export interface OddsApiEvent {
  id: string;
  sport_key: string;
  commence_time: string;
  home_team: string | null;
  away_team: string | null;
  bookmakers: OddsApiBookmaker[];
}

interface SportEntry {
  key: string;
  title: string;
  description: string;
  active: boolean;
  has_outrights: boolean;
}

function apiKey(): string {
  const key = process.env.ODDS_API_KEY;
  if (!key) {
    throw new Error("ODDS_API_KEY environment variable is not set");
  }
  return key;
}

async function request<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${ODDS_API_BASE_URL}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("apiKey", apiKey());

  const safeUrl = `${url.origin}${url.pathname}`; // never log the API key
  const res = await fetch(url.toString());
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    logger.error(
      { url: safeUrl, status: res.status, body: body.slice(0, 500) },
      "[win-odds] The Odds API request failed",
    );
    throw new Error(`The Odds API request failed: ${res.status} ${safeUrl}`);
  }
  const remaining = res.headers.get("x-requests-remaining");
  if (remaining !== null) {
    logger.info({ url: safeUrl, remaining }, "[win-odds] Odds API quota remaining");
  }
  return (await res.json()) as T;
}

/**
 * Find the sport key that carries NFL season win totals. Futures sport keys
 * on The Odds API are seasonal, so prefer live discovery over a hardcoded
 * value. Returns null when the market is not currently offered.
 */
export async function discoverWinTotalsSportKey(): Promise<string | null> {
  // Explicit override always wins (also useful the moment the seasonal
  // market appears under a key our heuristic doesn't match).
  if (process.env.ODDS_API_SPORT_KEY) return process.env.ODDS_API_SPORT_KEY;
  try {
    const sports = await request<SportEntry[]>("/sports", { all: "true" });
    const candidates = sports.filter(
      (s) =>
        s.key.startsWith("americanfootball_nfl") &&
        /win\s*total/i.test(`${s.key.replace(/_/g, " ")} ${s.title} ${s.description}`),
    );
    const active = candidates.find((s) => s.active) ?? candidates[0];
    if (active) return active.key;
    logger.warn(
      "[win-odds] NFL season win totals not currently offered by The Odds API; will retry on next scheduled run",
    );
    return null;
  } catch (err) {
    logger.error({ err }, "[win-odds] sport-key discovery failed");
    throw err;
  }
}

/**
 * Fetch season win-total odds events for the given sport key, limited to the
 * configured sportsbooks.
 */
export async function fetchWinTotalOdds(sportKey: string): Promise<OddsApiEvent[]> {
  return request<OddsApiEvent[]>(`/sports/${sportKey}/odds`, {
    regions: "us",
    oddsFormat: "american",
    dateFormat: "iso",
    bookmakers: SPORTSBOOKS.map((b) => b.key).join(","),
  });
}
