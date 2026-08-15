// Vegas Fantasy Rankings (pure).
//
// Rankings are NOT a raw fantasy-points sort. We rank by VALUE OVER
// REPLACEMENT (VOR), where the replacement baseline at each position is set
// by league-wide STARTER DEMAND — the same idea as Redraft's
// buildValueScorer (decisionScoring.ts), simplified for a draft-free context.
//
// Methodology
// -----------
// 1. Starter demand per position, league-wide:
//      dedicated = slots(pos) * teams          (QB/RB/WR/TE dedicated slots)
//      flex pool = flexSlots * teams            (RB/WR/TE eligible)
//      superflex = (superflex ? 1 : 0) * teams  (accrues to QB)
//    Flex demand is allocated COMPETITIVELY: each flex slot goes to whichever
//    eligible position's next-best available player has the highest fantasy
//    points above that position's own dedicated baseline (raw points are not
//    comparable across positions, so we compare over-baseline edges).
// 2. Replacement baseline = the fantasy points of the first player BEYOND the
//    total (dedicated + won-flex) demand at his position. Positions with zero
//    demand get the top player as baseline (a pure bench body ⇒ ~0 VOR).
// 3. VOR = max(0, fantasyPoints - baseline). Overall rank = VOR desc, ties
//    broken by raw fantasy points. Positional ranks are computed the same way
//    within each position.
import type { League } from "@/lib/scoring/league";
import type { VegasProjection } from "@/lib/vegas/projectionEngine";

export interface RankedPlayer extends VegasProjection {
  /** Value over replacement (>= 0). */
  vor: number;
  /** Replacement baseline used for this player's position. */
  replacementBaseline: number;
  /** 1-based overall Vegas rank (by VOR, tie-break FP). */
  overallRank: number;
  /** 1-based positional Vegas rank (by VOR, tie-break FP). */
  positionRank: number;
}

const FLEX_ELIGIBLE = ["RB", "WR", "TE"];
const RANKABLE = ["QB", "RB", "WR", "TE"];

/**
 * Compute Vegas overall + positional ranks from a set of projections.
 * K/DEF are omitted gracefully (no props/projection data exists for them).
 */
export function computeVegasRankings(
  projections: VegasProjection[],
  league: League,
): RankedPlayer[] {
  const teams = league.size;

  // Fantasy points per position, best-first.
  const byPos = new Map<string, number[]>();
  for (const p of projections) {
    const pos = p.position.toUpperCase();
    if (!RANKABLE.includes(pos)) continue;
    const list = byPos.get(pos) ?? [];
    list.push(p.fantasyPoints);
    byPos.set(pos, list);
  }
  for (const list of byPos.values()) list.sort((a, b) => b - a);

  // Dedicated demand per position (slots * teams).
  const dedicated: Record<string, number> = {
    QB: league.qbSlots * teams + (league.superflex ? teams : 0),
    RB: league.rbSlots * teams,
    WR: league.wrSlots * teams,
    TE: league.teSlots * teams,
  };

  // Per-position dedicated baseline: the first player past the dedicated
  // slots (used to compare flex-worthiness across positions on a common
  // footing). Zero dedicated slots ⇒ measure from the top of the pool.
  const posFloor = new Map<string, number>();
  for (const [pos, list] of byPos) {
    const d = Math.min(dedicated[pos] ?? 0, list.length);
    posFloor.set(pos, list[d] ?? list[list.length - 1] ?? 0);
  }
  const marginalValue = (pos: string, rank: number): number => {
    const list = byPos.get(pos);
    if (!list || rank >= list.length) return -Infinity;
    return list[rank] - (posFloor.get(pos) ?? 0);
  };

  // Total demand starts at dedicated; flex slots are awarded competitively.
  const demand: Record<string, number> = { ...dedicated };
  const cursor: Record<string, number> = {
    QB: Math.round(dedicated.QB ?? 0),
    RB: Math.round(dedicated.RB ?? 0),
    WR: Math.round(dedicated.WR ?? 0),
    TE: Math.round(dedicated.TE ?? 0),
  };
  const flexSlots = league.flexSlots * teams;
  for (let s = 0; s < flexSlots; s++) {
    let bestPos: string | null = null;
    let bestMv = -Infinity;
    for (const pos of FLEX_ELIGIBLE) {
      const mv = marginalValue(pos, cursor[pos]);
      if (mv > bestMv) {
        bestMv = mv;
        bestPos = pos;
      }
    }
    if (!bestPos || bestMv <= 0) break;
    demand[bestPos] += 1;
    cursor[bestPos] += 1;
  }

  // Replacement baseline per position.
  const baseline = new Map<string, number>();
  for (const [pos, list] of byPos) {
    const n = Math.round(demand[pos] ?? 0);
    if (n <= 0) {
      baseline.set(pos, list[0] ?? 0);
    } else {
      baseline.set(pos, n < list.length ? list[n] : 0);
    }
  }

  // Attach VOR to every projection.
  const ranked: RankedPlayer[] = projections
    .filter((p) => RANKABLE.includes(p.position.toUpperCase()))
    .map((p) => {
      const pos = p.position.toUpperCase();
      const base = baseline.get(pos) ?? 0;
      const vor = Math.max(0, p.fantasyPoints - base);
      return {
        ...p,
        vor,
        replacementBaseline: base,
        overallRank: 0,
        positionRank: 0,
      };
    });

  // Overall rank: VOR desc, tie-break FP desc.
  const cmp = (a: RankedPlayer, b: RankedPlayer) =>
    b.vor - a.vor || b.fantasyPoints - a.fantasyPoints;
  ranked.sort(cmp);
  ranked.forEach((p, i) => {
    p.overallRank = i + 1;
  });

  // Positional rank: same ordering, per position.
  const posCounters = new Map<string, number>();
  for (const p of ranked) {
    const pos = p.position.toUpperCase();
    const next = (posCounters.get(pos) ?? 0) + 1;
    posCounters.set(pos, next);
    p.positionRank = next;
  }

  return ranked;
}
