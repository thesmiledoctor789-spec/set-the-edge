// Sleeper market data sync — fetches live ADP + season projections from
// Sleeper's public projections API when a Sleeper league is linked, and
// stores them as regular Market Data Layer datasets (provider "sleeper").
// The existing resolver then prefers them automatically via linkedPlatform.
//
// Pure data layer: no engine or recommendation logic is touched — the
// datasets flow through the same buildPlayerPool() path as CSV imports.
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { buildPlayerMatcher } from "@/lib/live/liveDraftEngine";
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

const PROJECTIONS_BASE = "https://api.sleeper.com/projections/nfl";

/** Sleeper's ADP key per league format ("adp_2qb" covers superflex). */
const ADP_FIELD: Record<LeagueFormat, string> = {
  Standard: "adp_std",
  "Half PPR": "adp_half_ppr",
  "Full PPR": "adp_ppr",
  Superflex: "adp_2qb",
};

interface SleeperProjectionRow {
  stats?: Record<string, number | null>;
  player?: {
    first_name?: string;
    last_name?: string;
    position?: string;
  };
}

function toStats(raw: Record<string, number | null>): ProjectionStats {
  const n = (key: string) => raw[key] ?? 0;
  return {
    ...EMPTY_PROJECTION_STATS,
    passingYards: n("pass_yd"),
    passingTds: n("pass_td"),
    interceptions: n("pass_int"),
    rushingAttempts: n("rush_att"),
    rushingYards: n("rush_yd"),
    rushingTds: n("rush_td"),
    receptions: n("rec"),
    receivingYards: n("rec_yd"),
    receivingTds: n("rec_td"),
    fumblesLost: n("fum_lost"),
  };
}

export interface SleeperMarketSyncResult {
  adpCount: number;
  projectionCount: number;
}

/**
 * Fetch Sleeper season projections (which embed format-specific ADP) and
 * save them as "sleeper" ADP + projection datasets for the given format.
 * Players are matched to the local pool by normalized name + position —
 * unmatched Sleeper rows are skipped; unmatched local players fall back to
 * built-in values inside buildPlayerPool().
 */
export async function syncSleeperMarketData(
  format: LeagueFormat,
  options: {
    season?: string;
    /** Ownership guard: checked after the fetch resolves — when it returns
     *  false (the import was reset/replaced meanwhile), NOTHING is saved. */
    isActive?: () => boolean;
  } = {},
): Promise<SleeperMarketSyncResult> {
  const season = options.season ?? new Date().getFullYear().toString();
  const params = new URLSearchParams({ season_type: "regular" });
  for (const pos of ["QB", "RB", "WR", "TE"]) params.append("position[]", pos);
  params.append("order_by", ADP_FIELD[format]);
  const res = await fetch(`${PROJECTIONS_BASE}/${season}?${params}`);
  if (!res.ok) {
    throw new Error(`Sleeper projections request failed (${res.status})`);
  }
  const rows = (await res.json()) as SleeperProjectionRow[];
  if (!Array.isArray(rows)) {
    throw new Error("Unexpected Sleeper projections response shape");
  }

  // Match through the same ambiguity-safe exact/initial+surname resolver used
  // by live drafts, so provider nicknames (Kenny/Kenneth, Nick/Nicholas) do
  // not silently lose valid ADP while duplicate identities are never guessed.
  const matcher = buildPlayerMatcher(MOCK_PLAYERS);
  const byPlayerId = new Map<string, SleeperProjectionRow>();
  for (const row of rows) {
    const p = row.player;
    if (!p?.position || (!p.first_name && !p.last_name)) continue;
    const playerId = matcher.matchIdentity(
      `${p.first_name ?? ""} ${p.last_name ?? ""}`,
      p.position,
    );
    if (playerId && !byPlayerId.has(playerId)) byPlayerId.set(playerId, row);
  }

  const adpField = ADP_FIELD[format];
  const adpEntries: AdpEntry[] = [];
  const projectionEntries: ProjectionEntry[] = [];
  for (const base of MOCK_PLAYERS) {
    const row = byPlayerId.get(base.playerId);
    const stats = row?.stats;
    if (!stats) continue;
    const adp = stats[adpField];
    // 999 is Sleeper's "unranked" sentinel — not a real ADP.
    if (typeof adp === "number" && adp > 0 && adp < 900) {
      adpEntries.push({ playerId: base.playerId, name: base.name, adp });
    }
    projectionEntries.push({
      playerId: base.playerId,
      name: base.name,
      stats: toStats(stats),
    });
  }

  if (options.isActive && !options.isActive()) {
    // Stale request — a newer import (or a reset) owns market data now.
    return { adpCount: 0, projectionCount: 0 };
  }

  const lastUpdated = new Date().toISOString();
  if (adpEntries.length > 0) {
    saveDataset({
      kind: "adp",
      providerId: "sleeper",
      format,
      lastUpdated,
      entries: adpEntries,
    });
  }
  if (projectionEntries.length > 0) {
    saveDataset({
      kind: "projections",
      providerId: "sleeper",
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
