// Base player pool assembly. POOL_ROWS is the canonical roster of players
// (a static reference snapshot); each player gets a stable playerKey and a
// default per-stat projection scaled by positional rank. This pool is the
// master list every platform's datasets and the sportsbook props are matched
// against, and its default projection is the STAT-LEVEL fallback source when a
// selected platform lacks a projection. It is NOT an ADP source and is never
// exposed as a comparable platform (Set the Edge ADP has been removed entirely).
import { POOL_ROWS } from "@/lib/market/playerPoolData";
import { buildDraftIQuProjection } from "@/lib/market/defaultProjection";
import { makePlayerKey } from "@/lib/market/marketModels";
import type { PartialProjectionStats } from "@/lib/scoring/types";

export interface PoolPlayer {
  playerKey: string;
  name: string;
  position: string;
  nflTeam: string;
  /** Reference ADP from the static pool snapshot (NOT a comparable platform). */
  adp: number;
  /** Positional rank by reference ADP (1 = best at the position). */
  positionRank: number;
  /** Default per-stat projection (partial — only projected stats). Stat fallback only. */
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
