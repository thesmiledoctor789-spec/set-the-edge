// Pure layout helpers for the visual Draft Board grid. No UI or React
// concerns — these map draft numbering onto a fixed team-column grid so the
// board can render snake order correctly (each team stays in one column; on
// even ("reverse") rounds the picks fill right-to-left).
import type { DraftPick } from "./models";

/** Snake draft direction for a 1-based round. Round 1 goes forward. */
export function isReverseRound(round: number): boolean {
  return round % 2 === 0;
}

export interface BoardCoord {
  /** 1-based round (grid row). */
  round: number;
  /** 1-based pick order within the round (left-to-right position on screen). */
  column: number;
  /** 1-based draft slot of the team that owns this pick. */
  draftSlot: number;
}

/**
 * Maps a 1-based overall pick number onto a fixed team-column grid.
 *
 * The grid keeps every team in a single, fixed column across all rounds
 * (column === draft slot). To visualise snake order we vary which overall
 * pick lands in which column: on odd rounds pick order runs left→right
 * (column === draftSlot); on even rounds it runs right→left, so the team in
 * slot N picks in the same column N but at pick position (size - N + 1)
 * within that round.
 *
 * Returns { round, column, draftSlot } where `column` equals `draftSlot`
 * (the on-screen column), and the reverse-round handling is reflected in the
 * pick-in-round arithmetic used by `overallPickAt`.
 */
export function coordForOverallPick(
  overallPick: number,
  teamCount: number,
): BoardCoord {
  if (teamCount < 1) throw new Error("teamCount must be >= 1");
  if (overallPick < 1) throw new Error("overallPick must be >= 1");
  const round = Math.ceil(overallPick / teamCount);
  const pickInRound = overallPick - (round - 1) * teamCount; // 1-based
  // Which team (draft slot) owns this pick, given snake direction.
  const draftSlot = isReverseRound(round)
    ? teamCount - pickInRound + 1
    : pickInRound;
  // The team's fixed on-screen column equals its draft slot.
  return { round, column: draftSlot, draftSlot };
}

/**
 * Inverse of {@link coordForOverallPick}: the overall pick number owned by a
 * given team (draft slot) in a given round. Used to fill each grid cell.
 */
export function overallPickAt(
  round: number,
  draftSlot: number,
  teamCount: number,
): number {
  if (teamCount < 1) throw new Error("teamCount must be >= 1");
  if (round < 1) throw new Error("round must be >= 1");
  if (draftSlot < 1 || draftSlot > teamCount) {
    throw new Error("draftSlot out of range");
  }
  const pickInRound = isReverseRound(round)
    ? teamCount - draftSlot + 1
    : draftSlot;
  return (round - 1) * teamCount + pickInRound;
}

// ── Authoritative board placement ────────────────────────────────────────────
// Live-synced / provider picks (and keepers flushed out of order) may carry an
// `overallPick` that does not match the LOCAL snake-slot arithmetic. The pick's
// true owner is always `DraftPick.teamId`, and its round is `DraftPick.round`
// (falling back to overall→round math only if round is missing). We therefore
// place each pick into its cell by (round, teamId) — never by trusting that the
// provider overall matches our snake schedule.

/** Grid cell key for a placed pick. */
export function boardCellKey(round: number, teamId: string): string {
  return `${round}:${teamId}`;
}

export interface BuildBoardIndexInput {
  draftHistory: DraftPick[];
  teamCount: number;
}

export interface BuildBoardIndexResult {
  /** Map of `${round}:${teamId}` → the authoritative pick for that cell. */
  index: Map<string, DraftPick>;
  /** Picks dropped because another pick already owned the same cell. */
  conflicts: DraftPick[];
}

/**
 * Builds the authoritative round×team placement index for the board. Each pick
 * is keyed by (round, teamId) — its true ownership — rather than by snake-slot
 * arithmetic, so provider/keeper picks with non-matching overall numbers still
 * land in the correct column.
 *
 * Conflict handling is explicit: if two picks claim the same (round, teamId)
 * cell, the FIRST one placed wins and later ones are collected in `conflicts`
 * (never silently misrendered elsewhere). Round is taken from `pick.round`
 * when present, otherwise derived from `overallPick`.
 */
export function buildBoardIndex(
  input: BuildBoardIndexInput,
): BuildBoardIndexResult {
  const { draftHistory, teamCount } = input;
  const index = new Map<string, DraftPick>();
  const conflicts: DraftPick[] = [];

  for (const pick of draftHistory) {
    const round =
      pick.round && pick.round > 0
        ? pick.round
        : teamCount > 0
          ? Math.ceil(pick.overallPick / teamCount)
          : 1;
    // Traded picks live in the ORIGINAL slot owner's column (the
    // chronological slot never moves); the cell renders the actual
    // picking team. Untraded picks key by their owner as before.
    const key = boardCellKey(round, pick.originalTeamId ?? pick.teamId);
    if (index.has(key)) {
      conflicts.push(pick);
      continue;
    }
    index.set(key, pick);
  }

  return { index, conflicts };
}
