import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  market: { snapshotId: "snap-1" as string | null, lastSuccessfulAt: null as string | null },
  onStatus: null as null | ((s: { dirty: boolean; pending: boolean }) => void),
}));
vi.mock("@clerk/react", () => ({ useAuth: () => ({ userId: "u1", isLoaded: true }) }));
vi.mock("@workspace/api-client-react", () => ({
  useListRankingSets: () => ({ data: { sets: [{ id: "s1", season: 2026, mode: "DRAFT", scoringFormat: "PPR", name: "s1" }] }, isLoading: false, error: null, refetch: vi.fn() }),
  getListRankingSetsQueryKey: () => ["/api/rankings/sets"],
  getGetRankingSetQueryKey: (id: string) => [`/api/rankings/sets/${id}`],
  useGetBackgroundLeagueSync: () => ({ data: { market: h.market } }),
  getGetBackgroundLeagueSyncQueryKey: () => ["/api/leagues/background-sync"],
}));
vi.mock("@/components/rankings/RankingsBoard", () => ({
  RankingsBoard: ({ onStatus }: any) => { h.onStatus = onStatus; return <div data-testid="board" />; },
}));
vi.mock("@/components/rankings/RankingSetSelector", () => ({ RankingSetSelector: () => null }));
vi.mock("@/components/rankings/CreateRankingDialog", () => ({ CreateRankingDialog: () => null }));
vi.mock("@/components/rankings/PlayerHeadshotsQueryProvider", () => ({ PlayerHeadshotsQueryProvider: ({ children }: any) => children }));

import { RankingsWorkspace } from "@/components/rankings/RankingsWorkspace";

afterEach(() => { cleanup(); h.market = { snapshotId: "snap-1", lastSuccessfulAt: null }; });

function setup() {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, "invalidateQueries");
  const ui = () => <QueryClientProvider client={qc}><RankingsWorkspace /></QueryClientProvider>;
  const r = render(ui());
  const setKeys = () => spy.mock.calls.map(([f]: any) => JSON.stringify(f?.queryKey)).filter(k => k?.includes("/api/rankings/sets"));
  return { rerender: () => r.rerender(ui()), setKeys, spy };
}

describe("RankingsWorkspace global market snapshot refresh", () => {
  it("does not refetch on first observation, refetches list + active set once when snapshot changes while clean", () => {
    const { rerender, setKeys } = setup();
    expect(setKeys()).toEqual([]);
    h.market = { snapshotId: "snap-2", lastSuccessfulAt: null };
    rerender();
    expect(setKeys()).toEqual(['["/api/rankings/sets"]', '["/api/rankings/sets/s1"]']);
    rerender();
    expect(setKeys()).toHaveLength(2);
  });

  it("defers refresh while edits are unsaved/saving and runs it once when the order settles", () => {
    const { rerender, setKeys } = setup();
    act(() => h.onStatus!({ dirty: true, pending: false }));
    h.market = { snapshotId: "snap-2", lastSuccessfulAt: null };
    rerender();
    expect(setKeys()).toEqual([]);
    act(() => h.onStatus!({ dirty: true, pending: true }));
    expect(setKeys()).toEqual([]);
    act(() => h.onStatus!({ dirty: false, pending: false }));
    expect(setKeys()).toEqual(['["/api/rankings/sets"]', '["/api/rankings/sets/s1"]']);
    act(() => h.onStatus!({ dirty: false, pending: false }));
    expect(setKeys()).toHaveLength(2);
  });
});
