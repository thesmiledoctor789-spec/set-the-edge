import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/api-client-react", () => ({ useGetRankingSet: vi.fn(), getGetRankingSetQueryKey: vi.fn() }));
vi.mock("./TierBoard", () => ({ TierBoard: () => null }));
vi.mock("./PlayerOverlay", () => ({ PlayerOverlay: () => null }));
vi.mock("./RankingPublication", () => ({ RankingPublication: () => null }));
vi.mock("./use-ranking-order", () => ({ useRankingOrder: vi.fn() }));
vi.mock("./export/RankingsExportMenu", () => ({ RankingsExportMenu: () => null }));

import { getListTierColorClass } from "./RankingsBoard";

describe("list tier separator colors", () => {
  it("follows TierBoard's palette by tier config index and wraps", () => {
    expect(getListTierColorClass(0, false)).toContain("bg-red-500/15");
    expect(getListTierColorClass(1, false)).toContain("bg-orange-500/15");
    expect(getListTierColorClass(8, false)).toBe(getListTierColorClass(0, false));
  });
  it("uses muted styling for Unassigned", () => {
    expect(getListTierColorClass(-1, true)).toContain("bg-muted/30");
  });
});
