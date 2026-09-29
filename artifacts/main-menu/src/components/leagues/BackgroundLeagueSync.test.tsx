import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { QueryClient, QueryClientProvider, type QueryFilters } from "@tanstack/react-query";
import type { BackgroundSyncResponse } from "@workspace/api-client-react";
import { userQueryKey } from "@/lib/query-keys";
import { BackgroundLeagueSync, isCurrentMarketQuery } from "./BackgroundLeagueSync";

const state = vi.hoisted(() => ({
  userId: "account-a" as string | null,
  location: "/leagues" as string,
  response: undefined as BackgroundSyncResponse | undefined,
  error: null as Error | null,
  mutate: vi.fn(),
}));
vi.mock("@clerk/react", () => ({
  useAuth: () => ({ isLoaded: true, userId: state.userId }),
}));
vi.mock("wouter", () => ({ useLocation: () => [state.location] }));
vi.mock("@workspace/api-client-react", async () => ({
  ...(await vi.importActual<typeof import("@workspace/api-client-react")>("@workspace/api-client-react")),
  useGetBackgroundLeagueSync: () => ({ data: state.response, isError: !!state.error, error: state.error }),
  useRequestBackgroundLeagueSync: () => ({ mutateAsync: state.mutate, isPending: false }),
}));

const provider = (status: "RUNNING" | "SUCCESS" | "FAILED" | "PARTIAL" | null = null) => ({
  state: status === "RUNNING" ? "SYNC_ALREADY_RUNNING" as const : "SYNC_NOT_NEEDED" as const,
  lastSuccessfulAt: status === "SUCCESS" ? "2026-01-01T00:00:00Z" : null,
  lastAttempt: status ? {
    id: "attempt-1", status, startedAt: "2026-01-01T00:00:00Z",
    completedAt: status === "RUNNING" ? null : "2026-01-01T00:01:00Z",
    error: status === "FAILED" ? "provider down" : null, counts: {},
  } : null,
  retryAt: null,
});
const response = (sleeper: "RUNNING" | "SUCCESS" | "FAILED" | "PARTIAL" | null,
  market: "RUNNING" | "SUCCESS" | "FAILED" | null = null,
  snapshotId: string | null = market === "SUCCESS" ? "market-v1" : null): BackgroundSyncResponse => ({
  leagues: [{ leagueId: "league-a", sleeper: provider(sleeper), statsguy: provider(market) },
    { leagueId: "league-b", sleeper: provider(null), statsguy: provider(null) }],
  market: { running: market === "RUNNING", lastSuccessfulAt: snapshotId ? "2026-01-01T00:00:00Z" : null,
    lastAttempt: provider(market).lastAttempt, retryAt: null,
    snapshotId, syncDate: snapshotId ? "2026-01-01" : null } as BackgroundSyncResponse["market"],
});

describe("persistent League IQ background synchronization", () => {
  let client: QueryClient;
  let invalidate: ReturnType<typeof vi.spyOn>;
  const view = () => render(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
  beforeEach(() => {
    state.userId = null;
    state.location = "/";
    state.response = undefined;
    state.error = null;
    state.mutate.mockReset().mockResolvedValue(response("RUNNING"));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue(undefined);
    render(<QueryClientProvider client={client}><BackgroundLeagueSync /></QueryClientProvider>);
    cleanup();
    state.userId = "account-a";
  });
  afterEach(() => { cleanup(); });

  it("admits once on authenticated app load even on rankings, never per league or route", async () => {
    const rendered = view();
    expect(state.mutate).toHaveBeenCalledTimes(1);
    state.location = "/rankings";
    await act(async () => { rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>); });
    expect(state.mutate).toHaveBeenCalledTimes(1);
    expect(state.mutate).toHaveBeenCalledWith({ data: {} });
    state.location = "/leagues/league-a/trades";
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    expect(state.mutate).toHaveBeenCalledTimes(1);
    state.location = "/";
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    state.location = "/leagues/league-a";
    await act(async () => { rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>); });
    expect(state.mutate).toHaveBeenCalledTimes(1);
  });

  it("shows cached content during running sync, invalidates scoped reads on success and not on failure", async () => {
    state.location = "/leagues";
    state.response = response("RUNNING", "RUNNING");
    const rendered = view();
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId("status-league-background-sync").textContent).toContain("Updating league data");
    expect(invalidate).not.toHaveBeenCalledWith(expect.objectContaining({
      queryKey: userQueryKey("account-a", ["/api/leagues/league-a/overview"]),
    }));
    invalidate.mockClear();
    state.response = response("SUCCESS", "SUCCESS");
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    const predicate = (invalidate.mock.calls.find((call: unknown[]) => !!(call[0] as QueryFilters).predicate)?.[0] as QueryFilters | undefined)?.predicate as unknown as (query: { queryKey: readonly unknown[] }) => boolean;
    expect(predicate).toBeTruthy();
    for (const suffix of ["overview", "market-values", "power-rankings"])
      expect(predicate({ queryKey: userQueryKey("account-a", [`/api/leagues/league-b/${suffix}`]) })).toBe(true);
    expect(predicate({ queryKey: userQueryKey("account-b", ["/api/leagues/league-b/overview"]) })).toBe(false);
    invalidate.mockClear();
    state.response = response("FAILED", "FAILED");
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    expect(screen.getByText(/StatsGuy market data could not be refreshed/)).toBeTruthy();
    expect(invalidate.mock.calls.some((call: unknown[]) => !!(call[0] as QueryFilters).predicate)).toBe(false);
    fireEvent.click(screen.getByTestId("button-retry-background-sync"));
    expect(state.mutate).toHaveBeenCalledTimes(2);
  });

  it("only a new global version invalidates cached current market reads across all leagues and rankings", async () => {
    state.location = "/rankings";
    state.response = response(null, "SUCCESS", "market-v1");
    const rendered = view();
    await act(async () => { await Promise.resolve(); });
    invalidate.mockClear();
    state.response = response(null, "SUCCESS", "market-v2");
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ predicate: expect.any(Function) }));
    const predicate = (invalidate.mock.calls.find((call: unknown[]) => !!(call[0] as QueryFilters).predicate)?.[0] as QueryFilters | undefined)?.predicate as unknown as (query: { queryKey: readonly unknown[] }) => boolean;
    for (const league of ["league-a", "league-b"])
      for (const page of ["overview", "market-values", "power-rankings", "teams"])
        expect(predicate({ queryKey: userQueryKey("account-a", [`/api/leagues/${league}/${page}`]) })).toBe(true);
    expect(predicate({ queryKey: ["/api/rankings/baseline", { mode: "DRAFT" }] })).toBe(true);
    expect(predicate({ queryKey: ["/api/rankings/sets/immutable"] })).toBe(false);
    expect(predicate({ queryKey: userQueryKey("account-b", ["/api/leagues/league-b/overview"]) })).toBe(false);
    invalidate.mockClear();
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("checks the global market without leagues and keeps a last successful snapshot after failure", async () => {
    state.response = { ...response(null, "RUNNING"), leagues: [] };
    const rendered = view();
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId("status-league-background-sync").textContent).toContain("Updating StatsGuy market data");
    const failed = response(null, "FAILED", "market-v1");
    state.response = { ...failed, leagues: [], market: { ...failed.market,
      lastAttempt: { ...failed.market.lastAttempt!, startedAt: "2026-01-02T00:00:00Z" } } };
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    expect(screen.getByTestId("status-league-background-sync").textContent).toContain("last successful snapshot");
    expect(screen.getByTestId("text-statsguy-last-updated")).toBeTruthy();
    fireEvent.click(screen.getByTestId("button-retry-background-sync"));
    expect(state.mutate).toHaveBeenCalledTimes(2);
  });

  it("rechecks the global UTC day without remounting or a per-league admission", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T23:59:50Z"));
      state.response = { ...response(null, "SUCCESS"), leagues: [] };
      const rendered = view();
      expect(state.mutate).toHaveBeenCalledTimes(1);
      rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
      expect(state.mutate).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(state.mutate).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not target saved rankings or another account's caches", () => {
    expect(isCurrentMarketQuery(["/api/rankings/sets/1/order"], "account-a")).toBe(false);
    expect(isCurrentMarketQuery(["/api/rankings/sets/1/history"], "account-a")).toBe(false);
  });

  it("preserves the previous state and offers retry when admission or status fails", async () => {
    state.location = "/leagues";
    state.error = new Error("Status unavailable");
    state.mutate.mockRejectedValue(new Error("Admission unavailable"));
    view();
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("alert").textContent).toContain("Admission unavailable");
    expect(screen.getByTestId("button-retry-background-sync")).toBeTruthy();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("never writes an old account's completion into a new account's cache", async () => {
    let complete!: (value: BackgroundSyncResponse) => void;
    state.mutate.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    state.location = "/leagues";
    const rendered = view();
    state.userId = "account-b";
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    invalidate.mockClear();
    await act(async () => { complete(response("RUNNING")); await Promise.resolve(); });
    expect(invalidate.mock.calls.every((call: unknown[]) => !JSON.stringify((call[0] as { queryKey?: unknown })?.queryKey).includes("account-a"))).toBe(true);
  });

  it("does not treat a cached successful attempt as completion of the newly admitted job", async () => {
    const previous = response("SUCCESS");
    state.location = "/leagues";
    state.response = previous;
    state.mutate.mockResolvedValue({
      ...previous, leagues: previous.leagues.map(league => ({
        ...league, sleeper: { ...league.sleeper, state: "SYNC_STARTED" },
      })),
    });
    const rendered = view();
    await act(async () => { await Promise.resolve(); });
    invalidate.mockClear();
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    expect(invalidate).not.toHaveBeenCalled();
    state.response = { ...previous, leagues: previous.leagues.map(league => ({
      ...league, sleeper: { ...league.sleeper, lastAttempt: {
        ...league.sleeper.lastAttempt!, id: "attempt-2",
      } },
    })) };
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    expect(invalidate).toHaveBeenCalled();
  });
});