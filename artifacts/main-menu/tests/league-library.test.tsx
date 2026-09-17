import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { LeagueListItem, LeagueSyncState } from "@workspace/api-client-react";

const mocks = vi.hoisted(() => ({
  auth: { isLoaded: true, userId: "library-user" as string | null },
  list: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock("@clerk/react", () => ({ useAuth: () => mocks.auth }));
vi.mock("@workspace/api-client-react", () => ({
  getListLeaguesQueryKey: () => ["/api/leagues"],
  useListLeagues: (...args: unknown[]) => mocks.list(...args),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    <a href={href} {...props}>{children}</a>,
  useLocation: () => ["/leagues", vi.fn()],
}));

import { Leagues } from "@/pages/Leagues";
import { LeagueAuthBoundary } from "@/components/leagues/LeagueAuthBoundary";

const fresh: LeagueSyncState = {
  lastSuccessfulSyncAt: "2025-09-01T12:00:00Z",
  lastAttempt: null,
  isStale: false,
  staleReason: null,
};
function makeLeague(overrides: Partial<LeagueListItem> = {}): LeagueListItem {
  return {
    id: "league-one", name: "Sunday League", provider: "sleeper",
    providerLeagueId: "provider-one", season: "2026", teamCount: 14,
    scoringFormat: "Half PPR", pprValue: 0.5,
    selectedTeam: {
      id: "team-one", teamKey: "one", name: "Sunday Squad", managerName: null,
      source: "sleeper", isSelected: true, ownershipVerified: false,
    },
    syncStatus: "SYNCED", lastSuccessfulImport: "2025-08-01T12:00:00Z",
    sync: fresh,
    ...overrides,
  };
}
function showLeagues(leagues = [makeLeague()], extra: Record<string, unknown> = {}) {
  mocks.list.mockReturnValue({
    data: { leagues }, isLoading: false, error: null, isFetching: false,
    refetch: mocks.refetch, ...extra,
  });
}
function attempt(status: "FAILED" | "RUNNING" | "PARTIAL"): LeagueSyncState {
  return { ...fresh, isStale: true, lastAttempt: {
    id: "run", status, startedAt: "2025-09-02T00:00:00Z", completedAt: null,
    season: "2026", week: 1, counts: {}, warnings: [],
    error: "Internal provider error: do not expose",
  } };
}
beforeEach(() => {
  mocks.auth.isLoaded = true;
  mocks.auth.userId = "library-user";
  mocks.list.mockReset();
  mocks.refetch.mockReset();
  showLeagues();
});
afterEach(cleanup);

describe("My Leagues library", () => {
  it("renders metadata, selected team, and existing navigation with one list hook", () => {
    render(<Leagues />);
    const card = screen.getByRole("article", { name: "Sunday League" });
    for (const text of ["2026", "Sleeper", "14 Teams", "Half PPR", "Sunday Squad", "Your Team"]) {
      expect(within(card).getByText(text)).toBeTruthy();
    }
    expect(within(card).getByRole("link", { name: "Open League" }).getAttribute("href")).toBe("/leagues/league-one");
    expect(within(card).getByRole("link", { name: "Dashboard" }).getAttribute("href")).toBe("/?league=league-one");
    expect(screen.getByRole("link", { name: "Add League" }).getAttribute("href")).toBe("/leagues/add");
    expect(screen.queryByRole("button", { name: "Open League" })).toBeNull();
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(mocks.list.mock.calls[0][0].query).toMatchObject({
      enabled: true, queryKey: ["clerk-user", "library-user", "/api/leagues"],
      staleTime: 0, refetchOnMount: "always",
    });
  });

  it("links unselected teams to the existing League Hub without choosing or storing a team", () => {
    showLeagues([makeLeague({ selectedTeam: null })]);
    const storage = vi.spyOn(Storage.prototype, "setItem");
    render(<Leagues />);
    expect(screen.getByRole("link", { name: "Select your team" }).getAttribute("href")).toBe("/leagues/league-one");
    expect(screen.queryByText("Sunday Squad")).toBeNull();
    expect(storage).not.toHaveBeenCalled();
    storage.mockRestore();
  });

  it("keeps server ordering and handles multiple league formats/providers", () => {
    showLeagues([
      makeLeague({ id: "z", name: "Z League" }),
      makeLeague({ id: "a", name: "A League", provider: "local", sync: undefined, scoringFormat: "Full PPR", season: "2024", teamCount: 10 }),
    ]);
    render(<Leagues />);
    expect(screen.getAllByRole("article").map(card => within(card).getByRole("heading").textContent)).toEqual(["Z League", "A League"]);
    expect(screen.getByText("2 leagues")).toBeTruthy();
    expect(screen.getByText("Local import")).toBeTruthy();
    expect(screen.getByText("Full PPR")).toBeTruthy();
    expect(screen.getByText("Imported league")).toBeTruthy();
    expect(screen.getByText(/Last imported:/)).toBeTruthy();
    expect(mocks.list).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Up to date", fresh],
    ["Sync needed", { ...fresh, isStale: true }],
    ["Sync failed", attempt("FAILED")],
    ["Sync in progress", attempt("RUNNING")],
    ["Incomplete sync", attempt("PARTIAL")],
    ["Never synced", { ...fresh, lastSuccessfulSyncAt: null, isStale: true }],
    ["Sync status unavailable", undefined],
  ] as const)("shows %s from server sync state rather than import status or a client TTL", (label, sync) => {
    showLeagues([makeLeague({ sync })]);
    render(<Leagues />);
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByText(/Internal provider error/)).toBeNull();
    expect(screen.queryByText("SYNCED")).toBeNull();
    if (sync?.lastSuccessfulSyncAt) {
      expect(screen.getByText(/Last successful sync:/)).toBeTruthy();
      expect(document.querySelector("time")?.getAttribute("datetime")).toBe("2025-09-01T12:00:00.000Z");
    }
  });

  it("renders no fake cards in the empty state and keeps the add path obvious", () => {
    showLeagues([]);
    render(<Leagues />);
    expect(screen.getByText("No leagues yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Import Your First League" }).getAttribute("href")).toBe("/leagues/add");
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("shows accessible skeleton loading without an empty-state flash", () => {
    showLeagues([], { data: undefined, isLoading: true });
    render(<Leagues />);
    expect(screen.getByRole("status", { name: "Loading your leagues" })).toBeTruthy();
    expect(screen.queryByText("No leagues yet")).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("provides a safe retry action and disables it while fetching", () => {
    showLeagues([], { error: new Error("SQL stack trace: private") });
    const view = render(<Leagues />);
    expect(screen.getByRole("alert").textContent).toContain("Failed to load leagues");
    expect(screen.queryByText(/SQL stack trace/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
    showLeagues([], { error: new Error("private"), isFetching: true });
    view.rerender(<Leagues />);
    expect((screen.getByRole("button", { name: "Retrying…" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([401, 403])("hides cached private cards when access fails with %s", status => {
    showLeagues([makeLeague()], { error: { status } });
    render(<Leagues />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText("Sunday League")).toBeNull();
  });

  it("preserves the existing sign-in boundary and makes no unauthenticated list request", () => {
    mocks.auth.userId = null;
    render(<LeagueAuthBoundary><Leagues /></LeagueAuthBoundary>);
    expect(screen.getByRole("heading", { name: "Sign in to My Leagues" })).toBeTruthy();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(screen.queryByText("Sunday League")).toBeNull();
  });

  it("disables the query and hides retained data while auth is unresolved", () => {
    mocks.auth.isLoaded = false;
    render(<Leagues />);
    expect(mocks.list.mock.calls[0][0].query.enabled).toBe(false);
    expect(screen.queryByText("Sunday League")).toBeNull();
  });
});