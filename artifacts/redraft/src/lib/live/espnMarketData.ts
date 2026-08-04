// ESPN market data sync — live ADP + season projections from ESPN's public
// fantasy API, stored as regular Market Data Layer datasets ("espn").
// Mirrors sleeperMarketData: pure data layer, resolver picks the datasets
// up via linkedPlatform, no engine logic touched.
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { normalizeName } from "@/lib/live/liveDraftEngine";
import { ESPN_POSITION_BY_ID } from "@/lib/live/espnDraftProvider";
import { saveDataset } from "@/lib/market/marketRegistry";
import type {
  AdpEntry,
  LeagueFormat,
  ProjectionEntry,
} from "@/lib/market/marketModels";
import {
  EMPTY_PROJECTION_STATS,
  type ProjectionStats,
} from "@/lib/projections/types";

const ESPN_API =
  "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl";

/** ESPN stat id → ProjectionStats field. */
const STAT_FIELDS: Record<string, keyof ProjectionStats> = {
  "3": "passingYards",
  "4": "passingTds",
  "20": "interceptions",
  "23": "rushingAttempts",
  "24": "rushingYards",
  "25": "rushingTds",
  "53": "receptions",
  "42": "receivingYards",
  "43": "receivingTds",
  "72": "fumblesLost",
};

interface EspnKonaPlayer {
  player?: {
    fullName?: string;
    defaultPositionId?: number;
    ownership?: { averageDraftPosition?: number };
    stats?: {
      id: string;
      statSourceId: number;
      statSplitTypeId: number;
      stats?: Record<string, number>;
    }[];
  };
}

function toStats(raw: Record<string, number>): ProjectionStats {
  const out: ProjectionStats = { ...EMPTY_PROJECTION_STATS };
  for (const [id, field] of Object.entries(STAT_FIELDS)) {
    out[field] = Math.round((raw[id] ?? 0) * 10) / 10;
  }
  return out;
}

export interface EspnMarketSyncResult {
  adpCount: number;
  projectionCount: number;
}

/**
 * Fetch ESPN season projections + ADP (kona_player_info on the PPR league
 * defaults universe — ESPN publishes one ADP, not per-format) and save
 * them as "espn" datasets for the given format. Matching and fallbacks
 * work exactly like the Sleeper sync.
 */
export async function syncEspnMarketData(
  format: LeagueFormat,
  options: {
    season?: string;
    /** Ownership guard: checked after the fetch — when false, nothing saves. */
    isActive?: () => boolean;
  } = {},
): Promise<EspnMarketSyncResult> {
  const season = options.season ?? new Date().getFullYear().toString();
  const res = await fetch(
    `${ESPN_API}/seasons/${season}/segments/0/leaguedefaults/3?view=kona_player_info`,
    {
      headers: {
        "x-fantasy-filter": JSON.stringify({
          players: {
            limit: 500,
            sortDraftRanks: {
              sortPriority: 100,
              sortAsc: true,
              value: "PPR",
            },
          },
        }),
      },
    },
  );
  if (!res.ok) {
    throw new Error(`ESPN market data request failed (${res.status})`);
  }
  const data = (await res.json()) as { players?: EspnKonaPlayer[] };
  const rows = data.players;
  if (!Array.isArray(rows)) {
    throw new Error("Unexpected ESPN market data response shape");
  }

  const byKey = new Map<string, EspnKonaPlayer["player"]>();
  for (const row of rows) {
    const p = row.player;
    if (!p?.fullName) continue;
    const pos = ESPN_POSITION_BY_ID[p.defaultPositionId ?? 0];
    if (!pos) continue;
    const key = `${normalizeName(p.fullName)}|${pos}`;
    if (!byKey.has(key)) byKey.set(key, p);
  }

  const adpEntries: AdpEntry[] = [];
  const projectionEntries: ProjectionEntry[] = [];
  for (const base of MOCK_PLAYERS) {
    const p = byKey.get(
      `${normalizeName(base.name)}|${base.position.toUpperCase()}`,
    );
    if (!p) continue;
    const adp = p.ownership?.averageDraftPosition;
    if (typeof adp === "number" && adp > 0) {
      adpEntries.push({
        playerId: base.playerId,
        name: base.name,
        adp: Math.round(adp * 10) / 10,
      });
    }
    // Full-season projection: statSourceId 1 (projected), split 0 (season).
    const seasonStats = p.stats?.find(
      (s) =>
        s.statSourceId === 1 &&
        s.statSplitTypeId === 0 &&
        s.id.startsWith("10") &&
        s.id.endsWith(season),
    );
    if (seasonStats?.stats && Object.keys(seasonStats.stats).length > 0) {
      projectionEntries.push({
        playerId: base.playerId,
        name: base.name,
        stats: toStats(seasonStats.stats),
      });
    }
  }

  if (options.isActive && !options.isActive()) {
    // Stale request — a newer import (or a reset) owns market data now.
    return { adpCount: 0, projectionCount: 0 };
  }

  const lastUpdated = new Date().toISOString();
  if (adpEntries.length > 0) {
    saveDataset({
      kind: "adp",
      providerId: "espn",
      format,
      lastUpdated,
      entries: adpEntries,
    });
  }
  if (projectionEntries.length > 0) {
    saveDataset({
      kind: "projections",
      providerId: "espn",
      format,
      lastUpdated,
      entries: projectionEntries,
    });
  }
  return {
    adpCount: adpEntries.length,
    projectionCount: projectionEntries.length,
  };
}
