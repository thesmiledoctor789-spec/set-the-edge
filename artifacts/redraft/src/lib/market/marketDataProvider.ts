// Market Data Layer v1.0 — the resolver.
//
// Resolution is INDEPENDENT per dataset:
//   1. resolve the ADP source
//   2. resolve the projection source
//   3. (user overrides are applied downstream, by the Decision Engine's
//      User Preference component — never here, and never to CPU drafting)
//
// Priority for EACH source, independently:
//   1. linked league platform (when its dataset exists for the format)
//   2. the user's manual selection (when its dataset exists)
//   3. Set the Edge Default
//
// Engines consume the resolved values without knowing where they came
// from: the output of buildPlayerPool() is an ordinary PlayerSeed[] — the
// Simulation Engine keeps using market ADP only, and the Player Value /
// Decision engines keep reading projections off the player pool.
import type {
  DraftMarketContext,
  PlayerSeed,
} from "@/lib/draft/models";
import type { League } from "@/lib/league";
import { buildBasePool } from "@/lib/draft/mockPlayers";
import { byeWeekForTeam } from "@/lib/draft/byeWeeks";
import type {
  AdpDataset,
  LeagueFormat,
  MarketProviderId,
  MarketResolutionContext,
  ProjectionDataset,
  ResolvedMarketData,
} from "./marketModels";
import {
  datasetMeta,
  getAdpDataset,
  getProjectionDataset,
  providerLabel,
} from "./marketRegistry";

export const MARKET_RESOLVER_VERSION = "1.0.0";

/** The league format implied by league settings, used when nothing more
 *  specific was selected. Superflex outranks scoring for market purposes. */
export function formatFromLeague(league: League): LeagueFormat {
  if (league.superflex) return "Superflex";
  return league.scoring as LeagueFormat;
}

function resolveFormat(ctx: MarketResolutionContext): LeagueFormat {
  return ctx.selection?.format ?? ctx.format;
}

/** Rule chain for one source; falls back to Set the Edge Default, which always
 *  exists. Each dataset kind resolves independently. */
function resolveProviderChain(
  ctx: MarketResolutionContext,
  manual: MarketProviderId | null | undefined,
  exists: (providerId: MarketProviderId) => boolean,
): MarketProviderId {
  if (ctx.linkedPlatform && exists(ctx.linkedPlatform)) {
    return ctx.linkedPlatform;
  }
  if (manual && exists(manual)) return manual;
  return "draftiqu";
}

export function resolveAdp(ctx: MarketResolutionContext): AdpDataset {
  const format = resolveFormat(ctx);
  const providerId = resolveProviderChain(
    ctx,
    ctx.selection?.adpProviderId,
    (id) => getAdpDataset(id, format) !== null,
  );
  return getAdpDataset(providerId, format)!;
}

export function resolveProjections(
  ctx: MarketResolutionContext,
): ProjectionDataset {
  const format = resolveFormat(ctx);
  const providerId = resolveProviderChain(
    ctx,
    ctx.selection?.projectionProviderId,
    (id) => getProjectionDataset(id, format) !== null,
  );
  return getProjectionDataset(providerId, format)!;
}

export function resolveMarketData(
  ctx: MarketResolutionContext,
): ResolvedMarketData {
  const adp = resolveAdp(ctx);
  const projections = resolveProjections(ctx);
  return {
    adp,
    projections,
    adpSource: datasetMeta(adp),
    projectionSource: datasetMeta(projections),
  };
}

/** Plain-data source snapshot stored on a draft at creation time. */
export function draftMarketContext(
  resolved: ResolvedMarketData,
): DraftMarketContext {
  const snapshot = (meta: ResolvedMarketData["adpSource"]) => ({
    providerId: meta.providerId,
    providerLabel: meta.providerLabel,
    format: meta.format,
    lastUpdated: meta.lastUpdated,
  });
  return {
    resolverVersion: MARKET_RESOLVER_VERSION,
    adp: snapshot(resolved.adpSource),
    projections: snapshot(resolved.projectionSource),
  };
}

/**
 * Build the draft player pool from resolved market data. Player identity
 * (name, position, NFL team, bye) comes from the curated base pool; ADP
 * and projections come from the independently resolved datasets, falling
 * back per player to the base values when a dataset is missing a player.
 *
 * The base pool is LEAGUE-CONDITIONAL: kickers and team defenses are included
 * only when the league configures K/DST slots (buildBasePool). Callers that
 * have no league context (legacy/tests) fall back to a slot-free base, which
 * yields the QB/RB/WR/TE-only pool.
 */
export function buildPlayerPool(
  resolved: ResolvedMarketData,
  league: League,
): PlayerSeed[] {
  const adpById = new Map(
    resolved.adp.entries.map((e) => [e.playerId, e.adp]),
  );
  const statsById = new Map(
    resolved.projections.entries.map((e) => [e.playerId, e.stats]),
  );
  const projectionSource = providerLabel(resolved.projections.providerId);

  return buildBasePool(league).map((base) => ({
    ...base,
    // Bye week is always team-derived — never trust a per-player value, even
    // one that flowed in from the base pool or a synced dataset.
    byeWeek: byeWeekForTeam(base.nflTeam),
    adp: adpById.get(base.playerId) ?? base.adp,
    defaultProjection: statsById.has(base.playerId)
      ? { source: projectionSource, stats: statsById.get(base.playerId)! }
      : base.defaultProjection,
  })).sort((a, b) => a.adp - b.adp);
}
