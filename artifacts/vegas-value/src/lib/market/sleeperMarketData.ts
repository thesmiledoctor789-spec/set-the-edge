// Sleeper market data sync — browser-direct fetch of live ADP + season
// per-stat projections from Sleeper's public projections API. Adapted from
// artifacts/redraft/src/lib/live/sleeperMarketData.ts: same endpoint, same
// per-format ADP field, matched against Vegas Value's base pool by
// normalized name + position. Produces a PlatformDataset (cached separately).
import {
  BASE_POOL,
} from "@/lib/market/playerPool";
import {
  makePlayerKey,
  normalizeName,
  type AdpEntry,
  type PlatformDataset,
  type ProjectionEntry,
} from "@/lib/market/marketModels";
import type { PartialProjectionStats, ProjectionStats } from "@/lib/scoring/types";
import type { ScoringOption } from "@/lib/scoring/league";

const PROJECTIONS_BASE = "https://api.sleeper.com/projections/nfl";

/** Sleeper's ADP key per scoring format. */
const ADP_FIELD: Record<ScoringOption, string> = {
  Standard: "adp_std",
  "Half PPR": "adp_half_ppr",
  "Full PPR": "adp_ppr",
};

interface SleeperProjectionRow {
  stats?: Record<string, number | null>;
  player?: {
    first_name?: string;
    last_name?: string;
    position?: string;
  };
}

/** Sleeper stat key → ProjectionStats field. */
const SLEEPER_STAT_MAP: Record<string, keyof ProjectionStats> = {
  pass_yd: "passingYards",
  pass_td: "passingTds",
  pass_int: "interceptions",
  pass_att: "passingAttempts",
  pass_cmp: "completions",
  rush_att: "rushingAttempts",
  rush_yd: "rushingYards",
  rush_td: "rushingTds",
  rec: "receptions",
  rec_tgt: "receivingTargets",
  rec_yd: "receivingYards",
  rec_td: "receivingTds",
  fum_lost: "fumblesLost",
};

/**
 * Build a PARTIAL stat line from a Sleeper `stats` object. Only fields the
 * feed ACTUALLY returned are set — an absent field stays absent (unavailable),
 * never coerced to 0. A genuine `0` in the feed is preserved as a real zero.
 */
function toStats(raw: Record<string, number | null>): PartialProjectionStats {
  const stats: PartialProjectionStats = {};
  for (const [sleeperKey, field] of Object.entries(SLEEPER_STAT_MAP)) {
    const value = raw[sleeperKey];
    if (typeof value === "number" && Number.isFinite(value)) {
      stats[field] = value;
    }
  }
  return stats;
}

/**
 * Fetch Sleeper season projections (which embed format-specific ADP) and
 * return a Sleeper PlatformDataset for the given scoring format. Players are
 * matched to the base pool by normalized name + position; unmatched Sleeper
 * rows are skipped (unmatched pool players simply lack a Sleeper ADP).
 */
export async function syncSleeperMarketData(
  scoring: ScoringOption,
  options: { season?: string; fetchImpl?: typeof fetch } = {},
): Promise<PlatformDataset> {
  const doFetch = options.fetchImpl ?? fetch;
  const season = options.season ?? "2026";
  const params = new URLSearchParams({ season_type: "regular" });
  for (const pos of ["QB", "RB", "WR", "TE"]) params.append("position[]", pos);
  params.append("order_by", ADP_FIELD[scoring]);
  const res = await doFetch(`${PROJECTIONS_BASE}/${season}?${params}`);
  if (!res.ok) {
    throw new Error(`Sleeper projections request failed (${res.status})`);
  }
  const rows = (await res.json()) as SleeperProjectionRow[];
  if (!Array.isArray(rows)) {
    throw new Error("Unexpected Sleeper projections response shape");
  }

  // Index Sleeper rows by normalized name|position (first occurrence wins).
  const byKey = new Map<string, SleeperProjectionRow>();
  for (const row of rows) {
    const p = row.player;
    if (!p?.position || (!p.first_name && !p.last_name)) continue;
    const key = `${normalizeName(`${p.first_name ?? ""} ${p.last_name ?? ""}`)}|${p.position.toUpperCase()}`;
    if (!byKey.has(key)) byKey.set(key, row);
  }

  const adpField = ADP_FIELD[scoring];
  const adp: AdpEntry[] = [];
  const projections: ProjectionEntry[] = [];
  for (const base of BASE_POOL) {
    const row = byKey.get(`${normalizeName(base.name)}|${base.position}`);
    const stats = row?.stats;
    if (!stats) continue;
    const playerKey = makePlayerKey(base.name, base.nflTeam, base.position);
    const adpValue = stats[adpField];
    // 999 is Sleeper's "unranked" sentinel — not a real ADP.
    if (typeof adpValue === "number" && adpValue > 0 && adpValue < 900) {
      adp.push({
        playerKey,
        name: base.name,
        position: base.position,
        nflTeam: base.nflTeam,
        adp: adpValue,
      });
    }
    projections.push({
      playerKey,
      name: base.name,
      position: base.position,
      nflTeam: base.nflTeam,
      stats: toStats(stats),
    });
  }

  return {
    platform: "sleeper",
    scoring,
    lastUpdated: new Date().toISOString(),
    adp,
    projections,
  };
}
