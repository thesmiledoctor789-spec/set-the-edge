// Server-side provider for season-long NFL player props via The Odds API
// (https://the-odds-api.com). Follows the win-odds client pattern: the API key
// is read from ODDS_API_KEY and never logged; quota-remaining is logged.
//
// As of the current probe, The Odds API v4 does NOT offer a season-long NFL
// player-prop market (season market keys return INVALID_MARKET; per-event
// player props are empty pre-season and are not season-long). So this provider
// auto-discovers whether such a market exists and, if not, reports
// providerAvailable=false with an honest note and skips WITHOUT error spam.
// It never makes more than a few requests per refresh.

import { logger } from "../logger.js";
import { ODDS_API_BASE_URL, SPORTSBOOKS, normalizeMarketKey } from "./config.js";

export interface OddsApiOutcome {
  name: string; // "Over" | "Under" (player name usually in `description`)
  description?: string; // typically the player name
  price: number; // American odds when oddsFormat=american
  point?: number; // the prop line, e.g. 1250.5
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

// Candidate season-long player-prop market keys we probe for. The Odds API
// does not currently publish season-long player props under any of these; the
// list documents what we look for and lets us light up automatically if the
// market ever appears. (Season keys are speculative; per-event keys like
// player_pass_yds exist but are per-game, not season-long.)
const CANDIDATE_SEASON_MARKETS = [
  "player_pass_yds_season",
  "player_pass_tds_season",
  "player_rush_yds_season",
  "player_reception_yds_season",
  "player_receptions_season",
  "season_player_props",
];

export interface DiscoveryResult {
  providerAvailable: boolean;
  providerNote: string;
  sportKey: string | null;
  marketKeys: string[]; // discovered season-long player-prop market keys
}

export const PROVIDER_UNAVAILABLE_NOTE =
  "The Odds API does not currently offer a season-long NFL player-prop market " +
  "(season market keys return INVALID_MARKET; per-event player props are " +
  "per-game and empty pre-season). Serving seed/admin data; live refresh will " +
  "light up automatically once the market is published.";

function apiKey(): string {
  const key = process.env.ODDS_API_KEY;
  if (!key) throw new Error("ODDS_API_KEY environment variable is not set");
  return key;
}

async function request<T>(
  path: string,
  params: Record<string, string>,
): Promise<{ ok: true; data: T } | { ok: false; status: number; body: string }> {
  const url = new URL(`${ODDS_API_BASE_URL}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("apiKey", apiKey());

  const safeUrl = `${url.origin}${url.pathname}`; // never log the API key
  const res = await fetch(url.toString());
  const remaining = res.headers.get("x-requests-remaining");
  if (remaining !== null) {
    logger.info(
      { url: safeUrl, remaining },
      "[player-props] Odds API quota remaining",
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    return { ok: false, status: res.status, body: body.slice(0, 500) };
  }
  return { ok: true, data: (await res.json()) as T };
}

/**
 * Probe The Odds API for a season-long NFL player-prop market. Makes at most a
 * few requests: one /sports listing plus at most one market probe against an
 * NFL/season-specials sport key. Returns providerAvailable=false (with a note)
 * rather than throwing when the market simply isn't offered.
 */
export async function discoverSeasonPropMarkets(): Promise<DiscoveryResult> {
  try {
    const sportsRes = await request<SportEntry[]>("/sports", { all: "true" });
    if (!sportsRes.ok) {
      logger.warn(
        { status: sportsRes.status },
        "[player-props] /sports probe failed; treating provider as unavailable",
      );
      return {
        providerAvailable: false,
        providerNote: PROVIDER_UNAVAILABLE_NOTE,
        sportKey: null,
        marketKeys: [],
      };
    }

    // NFL main key plus any NFL season-specials/futures keys.
    const nflKeys = sportsRes.data
      .filter((s) => s.key.startsWith("americanfootball_nfl"))
      .map((s) => s.key);
    const sportKey = process.env.ODDS_API_PLAYER_PROPS_SPORT_KEY
      ? process.env.ODDS_API_PLAYER_PROPS_SPORT_KEY
      : (nflKeys.find((k) => k === "americanfootball_nfl") ?? nflKeys[0] ?? null);

    if (!sportKey) {
      logger.warn("[player-props] no NFL sport key found in /sports listing");
      return {
        providerAvailable: false,
        providerNote: PROVIDER_UNAVAILABLE_NOTE,
        sportKey: null,
        marketKeys: [],
      };
    }

    // A single market probe: ask for our candidate season markets at once. If
    // the API rejects them (INVALID_MARKET) or returns nothing, the season
    // player-prop market is not offered.
    const probe = await request<OddsApiEvent[]>(`/sports/${sportKey}/odds`, {
      regions: "us",
      oddsFormat: "american",
      dateFormat: "iso",
      markets: CANDIDATE_SEASON_MARKETS.join(","),
      bookmakers: SPORTSBOOKS.map((b) => b.key).join(","),
    });

    if (!probe.ok) {
      // Expected: 422 INVALID_MARKET. Log once at info level, not as an error.
      logger.info(
        { sportKey, status: probe.status },
        "[player-props] season player-prop market not offered by The Odds API (expected); skipping",
      );
      return {
        providerAvailable: false,
        providerNote: PROVIDER_UNAVAILABLE_NOTE,
        sportKey,
        marketKeys: [],
      };
    }

    // Provider responded 200: check whether any of our candidate markets
    // actually carried data.
    const found = new Set<string>();
    for (const ev of probe.data) {
      for (const bk of ev.bookmakers ?? []) {
        for (const mk of bk.markets ?? []) {
          if (normalizeMarketKey(mk.key)) found.add(mk.key);
        }
      }
    }
    if (found.size === 0) {
      logger.info(
        { sportKey },
        "[player-props] provider returned no season player-prop markets; skipping",
      );
      return {
        providerAvailable: false,
        providerNote: PROVIDER_UNAVAILABLE_NOTE,
        sportKey,
        marketKeys: [],
      };
    }

    logger.info(
      { sportKey, markets: [...found] },
      "[player-props] season player-prop markets discovered",
    );
    return {
      providerAvailable: true,
      providerNote: `Live season player props available for ${sportKey}.`,
      sportKey,
      marketKeys: [...found],
    };
  } catch (err) {
    logger.error({ err }, "[player-props] market discovery failed");
    return {
      providerAvailable: false,
      providerNote: PROVIDER_UNAVAILABLE_NOTE,
      sportKey: null,
      marketKeys: [],
    };
  }
}

/**
 * Fetch season player-prop odds events for the discovered sport key and market
 * keys. Only called when discovery reports providerAvailable=true.
 */
export async function fetchSeasonPlayerProps(
  sportKey: string,
  marketKeys: string[],
): Promise<OddsApiEvent[]> {
  const res = await request<OddsApiEvent[]>(`/sports/${sportKey}/odds`, {
    regions: "us",
    oddsFormat: "american",
    dateFormat: "iso",
    markets: marketKeys.join(","),
    bookmakers: SPORTSBOOKS.map((b) => b.key).join(","),
  });
  if (!res.ok) {
    logger.warn(
      { sportKey, status: res.status },
      "[player-props] fetch of season player props failed",
    );
    return [];
  }
  return res.data;
}
