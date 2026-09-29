import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BackgroundSyncResponse } from "@workspace/api-client-react";
import { userQueryKey } from "@/lib/query-keys";
import { BackgroundLeagueSync } from "./BackgroundLeagueSync";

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
  market: "RUNNING" | "SUCCESS" | "FAILED" | null = null): BackgroundSyncResponse => ({
  leagues: [{ leagueId: "league-a", sleeper: provider(sleeper), statsguy: provider(market) }],
  market: { running: market === "RUNNING", lastSuccessfulAt: null,
    lastAttempt: provider(market).lastAttempt, retryAt: null },
});

describe("persistent League IQ background synchronization", () => {
  let client: QueryClient;
  let invalidate: ReturnType<typeof vi.spyOn>;
  const view = () => render(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
  beforeEach(() => {
    state.userId = "account-a";
    state.location = "/";
    state.response = undefined;
    state.error = null;
    state.mutate.mockReset().mockResolvedValue(response("RUNNING"));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue(undefined);
    render(<QueryClientProvider client={client}><BackgroundLeagueSync /></QueryClientProvider>);
    cleanup();
  });
  afterEach(() => { cleanup(); });

  it("admits once on entry in StrictMode, never on league route changes, but checks again after leaving", async () => {
    const rendered = view();
    expect(state.mutate).not.toHaveBeenCalled();
    state.location = "/leagues";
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
    expect(state.mutate).toHaveBeenCalledTimes(2);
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
    const keys: string[] = invalidate.mock.calls.map((call: unknown[]) => JSON.stringify((call[0] as { queryKey?: unknown })?.queryKey));
    for (const suffix of ["overview", "settings", "market-values", "power-rankings"])
      expect(keys.some(key => key.includes("account-a") && key.includes(suffix))).toBe(true);
    expect(keys.some(key => key.includes("account-b"))).toBe(false);
    invalidate.mockClear();
    state.response = response("FAILED", "FAILED");
    rendered.rerender(<QueryClientProvider client={client}><StrictMode><BackgroundLeagueSync /></StrictMode></QueryClientProvider>);
    expect(screen.getByText(/Market refresh failed/)).toBeTruthy();
    expect(invalidate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("button-retry-background-sync"));
    expect(state.mutate).toHaveBeenCalledTimes(2);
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