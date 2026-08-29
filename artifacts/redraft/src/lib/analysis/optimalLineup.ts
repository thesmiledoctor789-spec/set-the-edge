import type { League } from "@/lib/league";
import type { Player } from "@/lib/draft/models";
import { isPlaceholderPlayerId } from "@/lib/draft/engine";
import { calculateFantasyPoints } from "@/lib/scoring/fantasyPoints";

const CORE_POSITIONS = ["QB", "RB", "WR", "TE"] as const;

/** Optimal projected starting-lineup points for a roster under the league slots. */
export function optimalLineupPoints(roster: Player[], league: League): number {
  const byPos: Record<string, number[]> = { QB: [], RB: [], WR: [], TE: [] };
  for (const player of roster) {
    if (isPlaceholderPlayerId(player.playerId)) continue;
    const position = player.position.toUpperCase();
    if (position in byPos) {
      byPos[position].push(
        calculateFantasyPoints(
          player.activeProjection.stats,
          league,
          player.position,
        ),
      );
    }
  }
  for (const position of CORE_POSITIONS) {
    byPos[position].sort((a, b) => b - a);
  }

  let total = 0;
  const take = (position: string, count: number) => {
    for (let index = 0; index < count; index++) {
      total += byPos[position].shift() ?? 0;
    }
  };
  take("QB", league.qbSlots);
  take("RB", league.rbSlots);
  take("WR", league.wrSlots);
  take("TE", league.teSlots);

  const flexPool = (positions: readonly string[]) =>
    positions
      .flatMap((position) =>
        byPos[position].map((projectedPoints, index) => ({
          position,
          index,
          projectedPoints,
        })),
      )
      .sort((a, b) => b.projectedPoints - a.projectedPoints);
  for (let slot = 0; slot < league.flexSlots; slot++) {
    const best = flexPool(["RB", "WR", "TE"])[0];
    if (!best) break;
    byPos[best.position].splice(best.index, 1);
    total += best.projectedPoints;
  }
  if (league.superflex) {
    const best = flexPool(CORE_POSITIONS)[0];
    if (best) {
      byPos[best.position].splice(best.index, 1);
      total += best.projectedPoints;
    }
  }
  return total;
}