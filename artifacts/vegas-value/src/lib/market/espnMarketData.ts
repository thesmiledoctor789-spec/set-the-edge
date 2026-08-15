// ESPN market data sync — browser-direct fetch of live ADP + season per-stat
// projections from ESPN's public fantasy API. Adapted from
// artifacts/redraft/src/lib/live/espnMarketData.ts. ESPN publishes ONE ADP
// (not per-format), so the same ADP is returned for every scoring format;
// only the fantasy-point scoring downstream differs by format.
import { BASE_POOL } from "@/lib/market/playerPool";
import {
  makePlayerKey,
  normalizeName,
  type AdpEntry,
  type PlatformDataset,
  type ProjectionEntry,
} from "@/lib/market/marketModels";
import type { PartialProjectionStats, ProjectionStats } from "@/lib/scoring/types";
import type { ScoringOption } from "@/lib/scoring/league";

const ESPN_API = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl";

/** ESPN defaultPositionId → position. */
const ESPN_POSITION_BY_ID: Record<number, string> = {
  1: "QB",
  2: "RB",
  3: "WR",
  4: "TE",
  5: "K",
  16: "D/ST",
};

/** ESPN stat id → ProjectionStats field. */
const STAT_FIELDS: Record<string, keyof ProjectionStats> = {
  "0": "passingAttempts",
  "1": "completions",
  "3": "passingYards",
  "4": "passingTds",
  "20": "interceptions",
  "23": "rushingAttempts",
  "24": "rushingYards",
  "25": "rushingTds",
  "58": "receivingTargets",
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

/**
 * Build a PARTIAL stat line from an ESPN stats map. Only stat ids the feed
 * ACTUALLY returned are set — absent stats stay unavailable (never zero). A
 * genuine `0` from ESPN is preserved as a real zero.
 */
function toStats(raw: Record<string, number>): PartialProjectionStats {
  const out: PartialProjectionStats = {};
  for (const [id, field] of Object.entries(STAT_FIELDS)) {
    const value = raw[id];
    if (typeof value === "number" && Number.isFinite(value)) {
      out[field] = Math.round(value * 10) / 10;
    }
  }
  return out;
}

/**
 * Fetch ESPN season projections + ADP (kona_player_info on the PPR league
 * defaults universe) and return an ESPN PlatformDataset. Matching works like
 * the Sleeper sync.
 */
export async function syncEspnMarketData(
  scoring: ScoringOption,
  options: { season?: string; fetchImpl?: typeof fetch } = {},
): Promise<PlatformDataset> {
  const doFetch = options.fetchImpl ?? fetch;
  const season = options.season ?? "2026";
  const res = await doFetch(
    `${ESPN_API}/seasons/${season}/segments/0/leaguedefaults/3?view=kona_player_info`,
    {
      headers: {
        "x-fantasy-filter": JSON.stringify({
          players: {
            limit: 500,
            sortDraftRanks: { sortPriority: 100, sortAsc: true, value: "PPR" },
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

  const adp: AdpEntry[] = [];
  const projections: ProjectionEntry[] = [];
  for (const base of BASE_POOL) {
    const p = byKey.get(`${normalizeName(base.name)}|${base.position}`);
    if (!p) continue;
    const playerKey = makePlayerKey(base.name, base.nflTeam, base.position);
    const adpValue = p.ownership?.averageDraftPosition;
    if (typeof adpValue === "number" && adpValue > 0) {
      adp.push({
        playerKey,
        name: base.name,
        position: base.position,
        nflTeam: base.nflTeam,
        adp: Math.round(adpValue * 10) / 10,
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
      projections.push({
        playerKey,
        name: base.name,
        position: base.position,
        nflTeam: base.nflTeam,
        stats: toStats(seasonStats.stats),
      });
    }
  }

  return {
    platform: "espn",
    scoring,
    lastUpdated: new Date().toISOString(),
    adp,
    projections,
  };
}
