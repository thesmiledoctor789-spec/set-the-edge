// Board orchestrator — combines props + platform datasets + scoring into the
// full Vegas Value board: per-player Vegas projection, VOR rankings, and a
// per-platform ADP comparison keyed by the focus platform. Pure given its
// inputs (datasets are fetched/cached upstream).
import type { League } from "@/lib/scoring/league";
import type { PlatformDataset, PlatformId } from "@/lib/market/marketModels";
import type { PartialProjectionStats } from "@/lib/scoring/types";
import { BASE_POOL_BY_KEY } from "@/lib/market/playerPool";
import type { PropsPlayer } from "@/lib/props/propsModels";
import {
  buildVegasProjection,
  type VegasProjection,
} from "@/lib/vegas/projectionEngine";
import { computeVegasRankings, type RankedPlayer } from "@/lib/vegas/rankings";
import {
  buildAdpRankMaps,
  comparePlayer,
  type PlatformComparison,
  type TierThresholds,
} from "@/lib/vegas/comparison";

export interface BoardPlayer extends RankedPlayer {
  /** DraftIQu consensus ADP for reference. */
  draftIQuAdp: number | null;
  /** Per-platform comparison (all available platforms). */
  comparisons: Partial<Record<PlatformId, PlatformComparison>>;
}

/**
 * A pool player that has NO sportsbook prop markets. These players are
 * EXCLUDED from Vegas rankings/VOR/disagreement output entirely — we never
 * fabricate a "Vegas" projection from platform defaults alone. They are
 * surfaced separately, clearly labeled, so the browser can list them without
 * any Vegas rank / FP / value badge.
 */
export interface NoMarketPlayer {
  playerKey: string;
  name: string;
  position: string;
  nflTeam: string;
  /** Per-platform ADP for reference only (no Vegas comparison). */
  platformAdp: Partial<Record<PlatformId, number>>;
}

export interface VegasValueBoard {
  /** Players WITH sportsbook markets — the ranked, comparable board. */
  players: BoardPlayer[];
  /** Players WITHOUT any market — excluded from rankings, listed separately. */
  noMarketPlayers: NoMarketPlayer[];
}

export interface BuildBoardInput {
  props: PropsPlayer[];
  /** Platform datasets keyed by platform id (draftiqu always present). */
  datasets: Partial<Record<PlatformId, PlatformDataset>>;
  /** Platform whose projections are the stat-level fallback source. */
  fallbackPlatform: PlatformId;
  league: League;
  tiers?: TierThresholds;
}

/** Pick the (partial) projection stats for a playerKey from a dataset. */
function platformStatsFor(
  dataset: PlatformDataset | undefined,
  playerKey: string,
): PartialProjectionStats | null {
  if (!dataset) return null;
  const entry = dataset.projections.find((p) => p.playerKey === playerKey);
  return entry ? entry.stats : null;
}

/** Does a player have at least one usable sportsbook market? */
function hasMarkets(propPlayer: PropsPlayer | undefined): propPlayer is PropsPlayer {
  return !!propPlayer && Object.keys(propPlayer.markets).length > 0;
}

/**
 * Build the full board. ONLY players with sportsbook prop markets are ranked
 * — the market lines are the primary signal, and the selected platform's
 * projections fill missing stats at the STAT level (never zero, never a
 * player-level "Vegas" projection conjured from platform defaults). Players
 * with no markets are returned separately in `noMarketPlayers` and never
 * enter VOR ranking or disagreement output.
 */
export function buildVegasValueBoard(input: BuildBoardInput): VegasValueBoard {
  const { props, datasets, fallbackPlatform, league } = input;
  const fallbackDataset = datasets[fallbackPlatform];
  const propsByKey = new Map(props.map((p) => [p.playerKey, p]));

  // Only players WITH markets are eligible for Vegas rankings.
  const projections: VegasProjection[] = [];
  const noMarketPlayers: NoMarketPlayer[] = [];
  for (const pool of BASE_POOL_BY_KEY.values()) {
    const propPlayer = propsByKey.get(pool.playerKey);
    if (!hasMarkets(propPlayer)) {
      // Excluded from rankings — surfaced separately with reference ADP only.
      const platformAdp: Partial<Record<PlatformId, number>> = {};
      for (const [platform, dataset] of Object.entries(datasets) as [
        PlatformId,
        PlatformDataset,
      ][]) {
        const entry = dataset?.adp.find((a) => a.playerKey === pool.playerKey);
        if (entry) platformAdp[platform] = entry.adp;
      }
      noMarketPlayers.push({
        playerKey: pool.playerKey,
        name: pool.name,
        position: pool.position,
        nflTeam: pool.nflTeam,
        platformAdp,
      });
      continue;
    }

    // Stat-level fallback: the selected platform's GENUINELY-present stats,
    // else the DraftIQu default projection. Both are partial — missing stats
    // stay unavailable and are never zero-filled.
    const platformStats: PartialProjectionStats =
      platformStatsFor(fallbackDataset, pool.playerKey) ??
      pool.defaultProjection ??
      {};

    projections.push(
      buildVegasProjection(
        {
          playerKey: pool.playerKey,
          name: pool.name,
          position: pool.position,
          nflTeam: pool.nflTeam,
          props: propPlayer.markets,
          platformStats,
        },
        league,
      ),
    );
  }

  const ranked = computeVegasRankings(projections, league);
  const rankedKeys = new Set(ranked.map((r) => r.playerKey));

  // Positional pool sizes for percentile diff.
  const positionPoolSize = new Map<string, number>();
  for (const r of ranked) {
    const pos = r.position.toUpperCase();
    positionPoolSize.set(pos, (positionPoolSize.get(pos) ?? 0) + 1);
  }

  // ADP rank maps per platform.
  const adpMaps: Partial<
    Record<PlatformId, ReturnType<typeof buildAdpRankMaps>>
  > = {};
  for (const [platform, dataset] of Object.entries(datasets) as [
    PlatformId,
    PlatformDataset,
  ][]) {
    if (!dataset) continue;
    adpMaps[platform] = buildAdpRankMaps(dataset.adp, rankedKeys);
  }

  const draftIQuMaps = adpMaps.draftiqu;

  const players = ranked.map((player) => {
    const comparisons: Partial<Record<PlatformId, PlatformComparison>> = {};
    for (const [platform, maps] of Object.entries(adpMaps) as [
      PlatformId,
      ReturnType<typeof buildAdpRankMaps>,
    ][]) {
      comparisons[platform] = comparePlayer(player, maps, {
        tiers: input.tiers,
        positionPoolSize,
      });
    }
    return {
      ...player,
      draftIQuAdp: draftIQuMaps?.adpByKey.get(player.playerKey) ?? null,
      comparisons,
    };
  });

  return { players, noMarketPlayers };
}
