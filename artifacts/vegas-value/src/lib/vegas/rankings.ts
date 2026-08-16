// Vegas Fantasy Rankings (pure).
//
// TWO DISTINCT, INTENTIONALLY SEPARATE CONCEPTS live here:
//
//   1. VEGAS PROJECTION RANK  (overallRank / positionRank)
//      A PURE Vegas fantasy-points ranking. Players are sorted by Vegas
//      fantasy points DESCENDING — nothing else. No ADP, scarcity, VORP,
//      replacement value, draft value, or user preferences influence it.
//      This is what the Player Browser's "Vegas Rank" column displays and
//      answers the question: "What does Vegas project?"
//
//   2. VEGAS DRAFT VALUE       (vor / draftValueOverallRank / …)
//      A VALUE-OVER-REPLACEMENT (VORP) metric where the replacement baseline
//      at each position is set by league-wide STARTER DEMAND — the same idea
//      as Redraft's buildValueScorer. This is a SEPARATE metric used ONLY by
//      the premium Draft Profile ("How should I draft?"). It MUST NEVER
//      influence the displayed Vegas Projection Rank.
//
// VOR methodology (draft value only)
// ----------------------------------
// 1. Starter demand per position, league-wide:
//      dedicated = slots(pos) * teams          (QB/RB/WR/TE dedicated slots)
//      flex pool = flexSlots * teams            (RB/WR/TE eligible)
//      superflex = (superflex ? 1 : 0) * teams  (accrues to QB)
//    Flex demand is allocated COMPETITIVELY: each flex slot goes to whichever
//    eligible position's next-best available player has the highest fantasy
//    points above that position's own dedicated baseline.
// 2. Replacement baseline = the fantasy points of the first player BEYOND the
//    total (dedicated + won-flex) demand at his position.
// 3. VOR = max(0, fantasyPoints - baseline). Draft-value ranks = VOR desc,
//    ties broken by raw fantasy points.
import type { League } from "@/lib/scoring/league";
import type { VegasProjection } from "@/lib/vegas/projectionEngine";

export interface RankedPlayer extends VegasProjection {
  // --- Vegas Projection Rank (PURE fantasy points, displayed as "Vegas Rank") ---
  /** 1-based overall Vegas rank by Vegas fantasy points DESC (tie-break: name). */
  overallRank: number;
  /** 1-based positional Vegas rank by Vegas fantasy points DESC. */
  positionRank: number;

  // --- Vegas Draft Value (VOR — SEPARATE metric, Draft Profile only) ---
  /** Value over replacement (>= 0). Never used for the displayed Vegas Rank. */
  vor: number;
  /** Replacement baseline used for this player's position. */
  replacementBaseline: number;
  /** 1-based overall draft-value rank (by VOR, tie-break FP). Draft Profile only. */
  draftValueOverallRank: number;
  /** 1-based positional draft-value rank (by VOR, tie-break FP). Draft Profile only. */
  draftValuePositionRank: number;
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

  // Attach the VOR draft-value metric to every projection.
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
        draftValueOverallRank: 0,
        draftValuePositionRank: 0,
      };
    });

  // === 1. VEGAS PROJECTION RANK — PURE fantasy points, DESC only. ===
  // This is the displayed "Vegas Rank". NO VOR / scarcity / ADP influence.
  // A higher Vegas FP ALWAYS yields a better (lower) rank. Ties are broken by
  // player name for determinism (never by VOR/position/scarcity).
  const fpCmp = (a: RankedPlayer, b: RankedPlayer) =>
    b.fantasyPoints - a.fantasyPoints || a.name.localeCompare(b.name);
  ranked.sort(fpCmp);
  ranked.forEach((p, i) => {
    p.overallRank = i + 1;
  });
  // Positional rank: same pure-FP ordering, counted within each position.
  {
    const posCounters = new Map<string, number>();
    for (const p of ranked) {
      const pos = p.position.toUpperCase();
      const next = (posCounters.get(pos) ?? 0) + 1;
      posCounters.set(pos, next);
      p.positionRank = next;
    }
  }

  // === 2. VEGAS DRAFT VALUE RANK — VOR desc (SEPARATE metric). ===
  // Computed on a copy so it NEVER reorders the pure Vegas projection ranks
  // above. Consumed only by the premium Draft Profile.
  {
    const vorOrder = [...ranked].sort(
      (a, b) => b.vor - a.vor || b.fantasyPoints - a.fantasyPoints,
    );
    const posCounters = new Map<string, number>();
    vorOrder.forEach((p, i) => {
      p.draftValueOverallRank = i + 1;
      const pos = p.position.toUpperCase();
      const next = (posCounters.get(pos) ?? 0) + 1;
      posCounters.set(pos, next);
      p.draftValuePositionRank = next;
    });
  }

  return ranked;
}
