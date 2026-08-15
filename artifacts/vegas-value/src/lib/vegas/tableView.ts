// Pure table view logic: filtering + sorting the board for the browser. Kept
// out of the component so it is directly unit-testable.
import type { BoardPlayer } from "@/lib/vegas/board";
import type { PlatformId } from "@/lib/market/marketModels";
import type { SortKey } from "@/components/PlayerTable";

export interface TableFilters {
  /** "ALL" or a specific position. */
  position: string;
  /** Free-text search over player name / team. */
  search: string;
}

export function filterRows(
  rows: BoardPlayer[],
  filters: TableFilters,
): BoardPlayer[] {
  const q = filters.search.trim().toLowerCase();
  return rows.filter((r) => {
    if (filters.position !== "ALL" && r.position !== filters.position) {
      return false;
    }
    if (q) {
      const hay = `${r.name} ${r.nflTeam}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** Sort rows by a key relative to the focus platform. */
export function sortRows(
  rows: BoardPlayer[],
  sortKey: SortKey,
  focusPlatform: PlatformId,
): BoardPlayer[] {
  const copy = [...rows];
  const diff = (r: BoardPlayer) => r.comparisons[focusPlatform]?.difference;
  const adp = (r: BoardPlayer) => r.comparisons[focusPlatform]?.platformAdp;

  switch (sortKey) {
    case "vegasRank":
      copy.sort((a, b) => a.overallRank - b.overallRank);
      break;
    case "adp":
      copy.sort(
        (a, b) => (adp(a) ?? Infinity) - (adp(b) ?? Infinity),
      );
      break;
    case "largestValue":
      // Most negative difference first (Vegas ranks higher than ADP = value).
      copy.sort((a, b) => (diff(a) ?? 0) - (diff(b) ?? 0));
      break;
    case "largestOvervaluation":
      // Most positive difference first (Vegas ranks lower than ADP).
      copy.sort((a, b) => (diff(b) ?? 0) - (diff(a) ?? 0));
      break;
    case "absDiff":
      copy.sort(
        (a, b) =>
          Math.abs(diff(b) ?? 0) - Math.abs(diff(a) ?? 0),
      );
      break;
    case "fantasyPoints":
      copy.sort((a, b) => b.fantasyPoints - a.fantasyPoints);
      break;
    case "position":
      copy.sort(
        (a, b) =>
          a.position.localeCompare(b.position) ||
          a.positionRank - b.positionRank,
      );
      break;
    case "name":
      copy.sort((a, b) => a.name.localeCompare(b.name));
      break;
  }
  return copy;
}
