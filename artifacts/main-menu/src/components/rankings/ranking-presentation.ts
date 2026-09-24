import type { RankingSetEntry } from "@workspace/api-client-react";

export function computePositionalRanks(entries: RankingSetEntry[]) {
  // Positional ranks are computed on the full (unfiltered) list, according to user's canonical order.
  const posCounts: Record<string, number> = {};
  const result: Record<string, string> = {};

  for (const entry of entries) {
    const pos = entry.position || "UNK";
    posCounts[pos] = (posCounts[pos] || 0) + 1;
    result[entry.canonicalPlayerId] = `${pos}${posCounts[pos]}`;
  }

  return result;
}

export function sortEntries(
  entries: RankingSetEntry[],
  sortMode: "my_rankings" | "market" | "difference",
  compareMode: boolean
) {
  if (!compareMode || sortMode === "my_rankings") {
    return entries;
  }

  return [...entries].sort((a, b) => {
    const mRankA = a.marketRank ?? null;
    const mRankB = b.marketRank ?? null;

    if (sortMode === "market") {
      if (mRankA === null && mRankB === null) return 0;
      if (mRankA === null) return 1;
      if (mRankB === null) return -1;
      return mRankA - mRankB;
    }

    if (sortMode === "difference") {
      const uRankA = typeof a.rank === "number" ? a.rank : 99999;
      const uRankB = typeof b.rank === "number" ? b.rank : 99999;

      const diffA = mRankA !== null ? mRankA - uRankA : -99999;
      const diffB = mRankB !== null ? mRankB - uRankB : -99999;

      if (mRankA === null && mRankB === null) return 0;
      if (mRankA === null) return 1;
      if (mRankB === null) return -1;

      // Sort Difference descending (positive first) ties canonical
      if (diffB !== diffA) return diffB - diffA;
      return uRankA - uRankB;
    }

    return 0;
  });
}
