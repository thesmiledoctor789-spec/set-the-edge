import React from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const ent = vi.hoisted(() => ({ premium: true }));
vi.mock("@workspace/access", () => ({
  useEntitlements: () => ({ isLoading: false, isError: false, refetch: vi.fn(), canAccess: (f: string) => ent.premium && f === "customRankings" }),
  UpgradeModal: () => null,
  CUSTOM_RANKINGS_BENEFITS: [],
}));
vi.mock("@/components/rankings/RankingsWorkspace", () => ({ RankingsWorkspace: () => <div data-testid="custom-workspace" /> }));
vi.mock("@/components/rankings/MarketRankings", () => ({ MarketRankings: () => <div data-testid="market-rankings" /> }));
vi.mock("@workspace/api-client-react", () => ({ getListRankingSetsQueryKey: () => ["/api/rankings/sets"] }));

import { RankingsExperience, isCustomRankingsQuery } from "@/components/rankings/RankingsExperience";

const custom = [
  ["/api/rankings/sets"],
  ["/api/rankings/sets/s1"],
  ["/api/rankings/sets/s1/players/p1/history"],
  ["/api/rankings/sets/s1/publication-status"],
];
const unrelated = [["/api/rankings/baseline", { mode: "DRAFT" }], ["/api/rankings/setsX"], ["entitlements", "u1"], ["/api/leagues"]];

afterEach(() => { cleanup(); ent.premium = true; });

describe("custom rankings cache revocation", () => {
  it("predicate matches list and per-set keys only", () => {
    custom.forEach(k => expect(isCustomRankingsQuery({ queryKey: k })).toBe(true));
    unrelated.forEach(k => expect(isCustomRankingsQuery({ queryKey: k })).toBe(false));
  });

  it("removes detail/history/status entries on revoke and retains unrelated ones", async () => {
    const qc = new QueryClient();
    [...custom, ...unrelated].forEach(k => qc.setQueryData(k, { cached: true }));
    const ui = () => <QueryClientProvider client={qc}><RankingsExperience /></QueryClientProvider>;
    const { rerender } = render(ui());
    ent.premium = false;
    await act(async () => { rerender(ui()); });
    await waitFor(() => custom.forEach(k => expect(qc.getQueryData(k)).toBeUndefined()));
    unrelated.forEach(k => expect(qc.getQueryData(k)).toEqual({ cached: true }));
  });

  it("does not remove cache if access is restored before cancellation settles", async () => {
    const qc = new QueryClient();
    custom.forEach(k => qc.setQueryData(k, { cached: true }));
    let release!: () => void;
    vi.spyOn(qc, "cancelQueries").mockReturnValue(new Promise<void>(r => { release = r; }));
    const ui = () => <QueryClientProvider client={qc}><RankingsExperience /></QueryClientProvider>;
    const { rerender } = render(ui());
    ent.premium = false;
    rerender(ui());
    ent.premium = true;
    rerender(ui());
    await act(async () => { release(); });
    custom.forEach(k => expect(qc.getQueryData(k)).toEqual({ cached: true }));
  });
});
