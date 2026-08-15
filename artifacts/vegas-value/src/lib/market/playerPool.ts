// Base player pool assembly. The DraftIQu ADP snapshot (POOL_ROWS) is the
// canonical roster of players; each player gets a stable playerKey and a
// DraftIQu default projection scaled by positional ADP rank. This pool is
// the DraftIQu platform dataset AND the master list every other platform's
// datasets and the sportsbook props are matched against.
import { POOL_ROWS } from "@/lib/market/playerPoolData";
import { buildDraftIQuProjection } from "@/lib/market/defaultProjection";
import {
  makePlayerKey,
  type AdpEntry,
  type PlatformDataset,
  type ProjectionEntry,
} from "@/lib/market/marketModels";
import type { PartialProjectionStats } from "@/lib/scoring/types";

export interface PoolPlayer {
  playerKey: string;
  name: string;
  position: string;
  nflTeam: string;
  /** DraftIQu consensus ADP. */
  adp: number;
  /** Positional rank by ADP (1 = best at the position). */
  positionRank: number;
  /** DraftIQu default per-stat projection (partial — only projected stats). */
  defaultProjection: PartialProjectionStats;
}

/** Fantasy-relevant positions Vegas Value projects. */
export const SUPPORTED_POSITIONS = ["QB", "RB", "WR", "TE"] as const;

function buildPool(): PoolPlayer[] {
  const posRanks = new Map<string, number>();
  return [...POOL_ROWS]
    .filter((r) =>
      (SUPPORTED_POSITIONS as readonly string[]).includes(
        r.position.toUpperCase(),
      ),
    )
    .sort((a, b) => a.adp - b.adp)
    .map((row) => {
      const pos = row.position.toUpperCase();
      const rank = (posRanks.get(pos) ?? 0) + 1;
      posRanks.set(pos, rank);
      return {
        playerKey: makePlayerKey(row.name, row.nflTeam, pos),
        name: row.name,
        position: pos,
        nflTeam: row.nflTeam,
        adp: row.adp,
        positionRank: rank,
        defaultProjection: buildDraftIQuProjection(pos, rank),
      };
    });
}

export const BASE_POOL: PoolPlayer[] = buildPool();

export const BASE_POOL_BY_KEY: ReadonlyMap<string, PoolPlayer> = new Map(
  BASE_POOL.map((p) => [p.playerKey, p]),
);

/**
 * Build the DraftIQu platform dataset (ADP + default projections) from the
 * base pool. DraftIQu ADP does not vary by scoring format, so `scoring` is
 * only recorded for parity with the other providers.
 */
export function buildDraftIQuDataset(
  scoring: PlatformDataset["scoring"],
): PlatformDataset {
  const adp: AdpEntry[] = [];
  const projections: ProjectionEntry[] = [];
  for (const p of BASE_POOL) {
    adp.push({
      playerKey: p.playerKey,
      name: p.name,
      position: p.position,
      nflTeam: p.nflTeam,
      adp: p.adp,
    });
    projections.push({
      playerKey: p.playerKey,
      name: p.name,
      position: p.position,
      nflTeam: p.nflTeam,
      stats: p.defaultProjection,
    });
  }
  return {
    platform: "draftiqu",
    scoring,
    lastUpdated: "static",
    adp,
    projections,
  };
}
