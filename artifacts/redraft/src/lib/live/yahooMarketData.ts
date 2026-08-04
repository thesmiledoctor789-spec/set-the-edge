// Yahoo market data sync — live ADP (draft_analysis average_pick) for the
// linked league, stored as a regular "yahoo" Market Data Layer dataset.
//
// Yahoo does not expose season projections via its public API, so ONLY the
// ADP dataset is saved — projections keep the existing fallback chain.
// Pure data layer: no engine or recommendation logic is touched.
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { normalizeName } from "@/lib/live/liveDraftEngine";
import { saveDataset } from "@/lib/market/marketRegistry";
import type { AdpEntry, LeagueFormat } from "@/lib/market/marketModels";
import { yahooFetch, yCol, yEnt, yNum, yStr } from "./yahooApi";

/** Pages of 25 players each — 300 covers every fantasy-relevant player. */
const PAGE_SIZE = 25;
const MAX_PLAYERS = 300;

export interface YahooMarketSyncResult {
  adpCount: number;
  projectionCount: number;
}

/**
 * Fetch Yahoo ADP for the linked league (players sorted by Yahoo overall
 * rank, with draft_analysis) and save it as the "yahoo" ADP dataset for the
 * given format. Matching mirrors the Sleeper/ESPN syncs: normalized
 * name + position; unmatched players fall back inside buildPlayerPool().
 */
export async function syncYahooMarketData(
  format: LeagueFormat,
  options: {
    /** League key the ADP is scoped to (Yahoo ADP is league-format aware). */
    leagueKey: string;
    /** Ownership guard: checked after the fetch — when false, nothing saves. */
    isActive?: () => boolean;
  },
): Promise<YahooMarketSyncResult> {
  const byKey = new Map<string, number>();
  for (let start = 0; start < MAX_PLAYERS; start += PAGE_SIZE) {
    const data = await yahooFetch(
      `league/${options.leagueKey}/players;start=${start};count=${PAGE_SIZE};sort=OR/draft_analysis`,
    );
    const merged = yEnt(
      (yEnt((data as Record<string, unknown>).fantasy_content) as {
        league?: unknown;
      }).league,
    );
    const players = yCol(merged.players, "player");
    if (players.length === 0) break; // past the end of the pool
    for (const raw of players) {
      const p = yEnt(raw);
      const name = yStr(yEnt(p.name).full);
      const position = yStr(p.display_position).split(",")[0] ?? "";
      const analysis = yEnt(p.draft_analysis);
      const adp = yNum(analysis.average_pick);
      if (!name || !position || adp <= 0) continue;
      const key = `${normalizeName(name)}|${position.toUpperCase()}`;
      if (!byKey.has(key)) byKey.set(key, adp);
    }
  }

  const adpEntries: AdpEntry[] = [];
  for (const base of MOCK_PLAYERS) {
    const adp = byKey.get(
      `${normalizeName(base.name)}|${base.position.toUpperCase()}`,
    );
    if (typeof adp === "number" && adp > 0) {
      adpEntries.push({
        playerId: base.playerId,
        name: base.name,
        adp: Math.round(adp * 10) / 10,
      });
    }
  }

  if (options.isActive && !options.isActive()) {
    // Stale request — a newer import (or a reset) owns market data now.
    return { adpCount: 0, projectionCount: 0 };
  }

  if (adpEntries.length > 0) {
    saveDataset({
      kind: "adp",
      providerId: "yahoo",
      format,
      lastUpdated: new Date().toISOString(),
      entries: adpEntries,
    });
  }
  return { adpCount: adpEntries.length, projectionCount: 0 };
}
