import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  auth: { userId: "user-a", isLoaded: true },
  listLeagues: vi.fn(),
  getLeagueOverview: vi.fn(),
  getLeague: vi.fn(),
  listTeams: vi.fn(),
  selectTeam: vi.fn(),
  syncLeague: vi.fn(),
  syncPending: false,
  syncReset: vi.fn(),
  previewImport: vi.fn(),
  importLeague: vi.fn(),
  setLocation: vi.fn(),
  refetchTeams: vi.fn(),
  routeId: "league-1",
  queryClient: {
    invalidateQueries: vi.fn(() => Promise.resolve()),
    setQueryData: vi.fn(),
  },
}));

vi.mock("@clerk/react", () => ({
  useAuth: () => mocks.auth,
}));

vi.mock("wouter", () => ({
  Link: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  useRoute: () => [true, { id: mocks.routeId }],
  useLocation: () => ["/", mocks.setLocation],
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => mocks.queryClient,
}));

vi.mock("@workspace/api-client-react", () => ({
  getListLeaguesQueryKey: () => ["/api/leagues"],
  getGetLeagueOverviewQueryKey: (id: string) => [`/api/leagues/${id}/overview`],
  getGetLeagueQueryKey: (id: string) => [`/api/leagues/${id}`],
  getListLeagueTeamsQueryKey: (id: string) => [`/api/leagues/${id}/teams`],
  getGetPowerRankingsQueryKey: (id: string) => [`/api/leagues/${id}/power-rankings`],
  getGetLeagueSettingsQueryKey: (id: string) => [`/api/leagues/${id}/settings`],
  useListLeagues: (...args: unknown[]) => mocks.listLeagues(...args),
  useGetLeagueOverview: (...args: unknown[]) => mocks.getLeagueOverview(...args),
  useGetLeague: (...args: unknown[]) => mocks.getLeague(...args),
  useListLeagueTeams: (...args: unknown[]) => mocks.listTeams(...args),
  useSelectLeagueTeam: () => ({
    mutateAsync: mocks.selectTeam,
    isPending: false,
  }),
  useSyncLeague: () => ({
    mutateAsync: mocks.syncLeague,
    isPending: mocks.syncPending,
    reset: mocks.syncReset,
  }),
  usePreviewLeagueImport: () => ({
    mutateAsync: mocks.previewImport,
    isPending: false,
  }),
  useImportLeague: () => ({
    mutateAsync: mocks.importLeague,
    isPending: false,
  }),
}));

import { AddLeague } from "@/pages/AddLeague";
import { LeagueDetail } from "@/pages/LeagueDetail";
import { Leagues } from "@/pages/Leagues";

const league = {
  id: "league-1",
  name: "The Historical League",
  provider: "local" as const,
  providerLeagueId: "local:league-1",
  season: "2025",
  status: "IMPORTED" as const,
  teamCount: 10,
  settings: { scoringFormat: "Full PPR" },
  access: {
    role: "owner" as const,
    selectedTeamId: null,
    selectedTeam: null,
    ownershipVerified: false,
  },
  lastSuccessfulImport: null,
};

const sleeperSyncState = {
  lastSuccessfulSyncAt: "2025-09-01T00:01:00.000Z",
  lastAttempt: {
    id: "run-1",
    status: "SUCCESS" as const,
    startedAt: "2025-09-01T00:00:00.000Z",
    completedAt: "2025-09-01T00:01:00.000Z",
    season: "2025",
    week: 1,
    counts: { teams: 12, rosters: 12 },
    warnings: [],
    error: null,
  },
  isStale: false,
  staleReason: null,
};

const sleeperLeague = {
  ...league,
  provider: "sleeper" as const,
  providerLeagueId: "sleeper-1",
  status: "SYNCED" as const,
  sync: sleeperSyncState,
};

const preview = {
  provider: "local" as const,
  providerLeagueId: "local:league-1",
  name: "The Historical League",
  season: "2025",
  teamCount: 10,
  settings: {} as never,
  teams: [],
  status: "PREVIEW" as const,
  warnings: [],
};

const localSnapshot = {
  id: "league-1",
  league: {
    name: "The Historical League",
    season: "2025",
    size: 10,
    scoring: "Full PPR",
    qbSlots: 1,
    rbSlots: 2,
    wrSlots: 2,
    teSlots: 1,
    flexSlots: 1,
    superflex: false,
    benchSpots: 5,
  },
};

const leagueOverview = {
  league,
  teams: [],
  observedWeek: null,
  standings: { rankSource: "UNAVAILABLE", rows: [] },
  matchups: [],
  rosters: [],
};

const sleeperLeagueOverview = {
  ...leagueOverview,
  league: sleeperLeague,
};

beforeEach(() => {
  mocks.auth.userId = "user-a";
  mocks.auth.isLoaded = true;
  mocks.listLeagues.mockReset();
  mocks.getLeagueOverview.mockReset();
  mocks.getLeague.mockReset();
  mocks.listTeams.mockReset();
  mocks.selectTeam.mockReset();
  mocks.syncLeague.mockReset();
  mocks.syncPending = false;
  mocks.syncReset.mockClear();
  mocks.previewImport.mockReset();
  mocks.importLeague.mockReset();
  mocks.setLocation.mockReset();
  mocks.refetchTeams.mockReset();
  mocks.queryClient.invalidateQueries.mockClear();
  mocks.queryClient.setQueryData.mockClear();
  mocks.routeId = "league-1";
  localStorage.clear();

  mocks.listLeagues.mockReturnValue({
    data: { leagues: [] },
    isLoading: false,
    error: null,
  });
  mocks.getLeagueOverview.mockReturnValue({
    data: leagueOverview,
    isLoading: false,
    error: null,
    refetch: mocks.refetchTeams,
  });
  mocks.getLeague.mockReturnValue({
    data: league,
    isLoading: false,
    error: null,
  });
  mocks.listTeams.mockReturnValue({
    data: { teams: [] },
    isLoading: false,
    error: null,
    refetch: mocks.refetchTeams,
  });
  mocks.selectTeam.mockResolvedValue({
    role: "owner",
    selectedTeamId: null,
    selectedTeam: null,
    ownershipVerified: false,
  });
  mocks.syncLeague.mockResolvedValue({
    leagueId: "league-1",
    run: {
      id: "run-1",
      status: "SUCCESS",
      startedAt: "2025-09-01T00:00:00.000Z",
      completedAt: "2025-09-01T00:01:00.000Z",
      season: "2025",
      week: 1,
      counts: {},
      warnings: [],
      error: null,
    },
    sync: {
      lastSuccessfulSyncAt: "2025-09-01T00:01:00.000Z",
      lastAttempt: null,
      isStale: false,
      staleReason: null,
    },
  });
  mocks.previewImport.mockResolvedValue(preview);
  mocks.importLeague.mockResolvedValue({ league, status: "IMPORTED", idempotent: false });
});

afterEach(() => {
  cleanup();
});

describe("Leagues rendered states", () => {
  it("renders the empty state", () => {
    render(<Leagues />);

    expect(screen.getByRole("heading", { name: "My Leagues" })).toBeTruthy();
    expect(screen.getByText("No leagues yet")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Import Your First League" }).getAttribute("href"),
    ).toBe("/leagues/add");
  });

  it("renders list cards and keeps the account in the query key", () => {
    mocks.listLeagues.mockReturnValue({
      data: {
        leagues: [
          {
            id: "league-1",
            name: "Card League",
            provider: "sleeper",
            season: "2025",
            teamCount: 12,
            scoringFormat: "Half PPR",
            syncStatus: "SYNCED",
            selectedTeam: { name: "My Team" },
            lastSuccessfulImport: null,
          },
        ],
      },
      isLoading: false,
      error: null,
    });

    render(<Leagues />);

    expect(screen.getByText("Card League")).toBeTruthy();
    expect(screen.getByText("My Team")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Open League" }).getAttribute("href"),
    ).toBe("/leagues/league-1");
    expect(mocks.listLeagues.mock.calls[0][0].query.queryKey).toEqual([
      "clerk-user",
      "user-a",
      "/api/leagues",
    ]);
  });

  it("changes private query keys when the Clerk account changes", () => {
    const view = render(<Leagues />);
    const firstKey = mocks.listLeagues.mock.calls[0][0].query.queryKey;

    mocks.auth.userId = "user-b";
    view.rerender(<Leagues />);

    const secondKey = mocks.listLeagues.mock.calls.at(-1)[0].query.queryKey;
    expect(firstKey).not.toEqual(secondKey);
    expect(secondKey).toContain("user-b");
  });
});

describe("League detail rendered states", () => {
  it("renders league details and the not-found state", () => {
    const view = render(<LeagueDetail />);
    expect(screen.getByRole("heading", { name: "The Historical League" })).toBeTruthy();
    expect(screen.getByText("League Settings")).toBeTruthy();

    mocks.getLeagueOverview.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: { status: 404, data: { error: "League not found" } },
    });
    view.rerender(<LeagueDetail />);
    expect(screen.getByRole("heading", { name: "League not found" })).toBeTruthy();
  });

  it("shows an explicit retry after a failed overview request, not a perpetual skeleton", () => {
    const refetch = vi.fn();
    mocks.getLeagueOverview.mockReturnValue({
      data: undefined, isLoading: true, error: new Error("Network error"), refetch,
    });
    render(<LeagueDetail />);
    expect(screen.getByRole("alert").textContent).toContain("The league request failed");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("renders a successful Sleeper sync and invalidates account-scoped data", async () => {
    mocks.getLeagueOverview.mockReturnValue({ data: sleeperLeagueOverview, isLoading: false, error: null });
    render(<LeagueDetail />);

    expect(screen.getByText("Sync status:")).toBeTruthy();
    expect(screen.getByText("SUCCESS")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sync Now" }));

    await waitFor(() => expect(mocks.syncLeague).toHaveBeenCalledWith({ leagueId: "league-1" }));
    expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(
      ["clerk-user", "user-a", "/api/leagues/league-1"],
      expect.any(Function),
    );
    expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(
      ["clerk-user", "user-a", "/api/leagues/league-1/overview"],
      expect.any(Function),
    );
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["clerk-user", "user-a", "/api/leagues"],
      exact: true,
    });
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["clerk-user", "user-a", "/api/leagues/league-1/overview"],
      exact: true,
    });
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["clerk-user", "user-a", "/api/leagues/league-1"],
      exact: true,
    });
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["clerk-user", "user-a", "/api/leagues/league-1/teams"],
      exact: true,
    });
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["clerk-user", "user-a", "/api/leagues/league-1/settings"],
      exact: true,
    });
  });

  it("renders partial sync warnings and resolution counts without hiding league content", () => {
    mocks.getLeagueOverview.mockReturnValue({
      data: {
        ...sleeperLeagueOverview,
        league: {
          ...sleeperLeague,
          sync: {
            ...sleeperSyncState,
            lastAttempt: {
              ...sleeperSyncState.lastAttempt,
              status: "PARTIAL" as const,
              counts: { unresolvedPlayers: 2, ambiguousPlayers: 1 },
              warnings: ["Two player IDs need review"],
            },
            isStale: true,
            staleReason: "The roster snapshot is incomplete",
          },
        }
      },
      isLoading: false,
      error: null,
    });
    render(<LeagueDetail />);

    expect(screen.getByRole("heading", { name: "The Historical League" })).toBeTruthy();
    expect(screen.getByText("League Settings")).toBeTruthy();
    expect(screen.getByText(/Latest sync was partial\. Displayed data may be incomplete and is not guaranteed fresh\./)).toBeTruthy();
    expect(screen.getByText(/Latest sync was partial\./).classList.contains("text-warning")).toBe(true);
    expect(screen.getByText(/Resolution\/processing counts: unresolvedPlayers 2, ambiguousPlayers 1/)).toBeTruthy();
  });

  it("keeps stale-data warning text readable on the dark translucent warning background", () => {
    mocks.getLeagueOverview.mockReturnValue({
      data: {
        ...sleeperLeagueOverview,
        league: {
          ...sleeperLeague,
          sync: { ...sleeperSyncState, isStale: true, staleReason: "Saved data is old" },
        },
      },
      isLoading: false,
      error: null,
    });
    render(<LeagueDetail />);
    const warning = screen.getByText("Data is stale: Saved data is old");
    expect(warning.classList.contains("text-warning")).toBe(true);
    expect(warning.classList.contains("text-warning-foreground")).toBe(false);
  });

  it("renders failed sync status while preserving existing league data", () => {
    mocks.getLeagueOverview.mockReturnValue({
      data: {
        ...sleeperLeagueOverview,
        league: {
          ...sleeperLeague,
          sync: {
            ...sleeperSyncState,
            lastAttempt: {
              ...sleeperSyncState.lastAttempt,
              status: "FAILED" as const,
              error: "Sleeper is temporarily unavailable",
            },
            isStale: true,
            staleReason: "The latest sync failed",
          },
        }
      },
      isLoading: false,
      error: null,
    });
    render(<LeagueDetail />);

    expect(screen.getByRole("heading", { name: "The Historical League" })).toBeTruthy();
    expect(screen.getByText("League Settings")).toBeTruthy();
    expect(screen.getByText(/Latest sync failed/)).toBeTruthy();
    expect(screen.getByText(/not current/)).toBeTruthy();
    expect(screen.getByText(/Sleeper is temporarily unavailable/)).toBeTruthy();
    expect(screen.getByText(/Last successful sync:/)).toBeTruthy();
  });

  it("keeps cached league content visible when a transient detail refresh fails", () => {
    mocks.getLeagueOverview.mockReturnValue({
      data: sleeperLeagueOverview,
      isLoading: false,
      error: {
        status: 503,
        data: { error: "League service temporarily unavailable" },
      },
    });
    render(<LeagueDetail />);

    expect(screen.getByRole("heading", { name: "The Historical League" })).toBeTruthy();
    expect(screen.getByText("League Settings")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/cached details; data may be stale/i);
    expect(screen.getByRole("alert").textContent).toMatch(/temporarily unavailable/i);
    expect(screen.queryByText("Data is current.")).toBeNull();
  });

  it("hides cached league content for an authorization or not-found detail error", () => {
    mocks.getLeagueOverview.mockReturnValue({
      data: sleeperLeagueOverview,
      isLoading: false,
      error: { status: 403, data: { error: "You do not have access to this league" } },
    });
    render(<LeagueDetail />);

    expect(screen.getByRole("heading", { name: "League not found" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "The Historical League" })).toBeNull();
  });

  it("lets a later authoritative GET replace the completed sync metadata", async () => {
    mocks.getLeagueOverview.mockReturnValue({ data: sleeperLeagueOverview, isLoading: false, error: null });
    const view = render(<LeagueDetail />);
    fireEvent.click(screen.getByRole("button", { name: "Sync Now" }));
    await waitFor(() => expect(mocks.syncLeague).toHaveBeenCalledWith({ leagueId: "league-1" }));

    const refreshedLeagueOverview = {
      ...sleeperLeagueOverview,
      league: {
        ...sleeperLeague,
        sync: {
          ...sleeperSyncState,
          lastAttempt: {
            ...sleeperSyncState.lastAttempt,
            status: "FAILED" as const,
            error: "A different session's refresh failed",
          },
          isStale: true,
          staleReason: "The latest refresh failed",
        },
      }
    };
    mocks.getLeagueOverview.mockReturnValue({ data: refreshedLeagueOverview, isLoading: false, error: null });
    view.rerender(<LeagueDetail />);

    expect(screen.getByText(/Latest sync failed/)).toBeTruthy();
    expect(screen.getByText(/A different session's refresh failed/)).toBeTruthy();
    expect(screen.queryByText("Data is current.")).toBeNull();
  });

  it("ignores a late sync response after navigating to another league", async () => {
    let rejectSync: (reason?: unknown) => void = () => {};
    mocks.syncLeague.mockReturnValue(
      new Promise((_, reject) => {
        rejectSync = reject;
      }),
    );
    mocks.getLeagueOverview.mockImplementation((leagueId: string) => ({
      data:
        leagueId === "league-1"
          ? sleeperLeagueOverview
          : {
              ...sleeperLeagueOverview,
              league: {
                ...sleeperLeague,
                id: "league-2",
                name: "Another League",
                providerLeagueId: "sleeper-2",
              }
            },
      isLoading: false,
      error: null,
    }));

    const view = render(<LeagueDetail />);
    fireEvent.click(screen.getByRole("button", { name: "Sync Now" }));
    await waitFor(() => expect(mocks.syncLeague).toHaveBeenCalledWith({ leagueId: "league-1" }));

    mocks.routeId = "league-2";
    view.rerender(<LeagueDetail />);
    expect(screen.getByRole("heading", { name: "Another League" })).toBeTruthy();

    rejectSync({ data: { error: "Late result from the previous league" } });
    await new Promise((r) => setTimeout(r, 0));
    expect(mocks.queryClient.invalidateQueries).not.toHaveBeenCalled();
    expect(screen.queryByText("Late result from the previous league")).toBeNull();
    expect(screen.getByRole("heading", { name: "Another League" })).toBeTruthy();
  });

  it("mounts the reusable selector with provider context and routes to the selected league", () => {
    mocks.listLeagues.mockReturnValue({
      data: {
        leagues: [
          {
            id: "league-1",
            name: "The Historical League",
            provider: "local",
            season: "2025",
          },
          {
            id: "league-2",
            name: "Another League",
            provider: "sleeper",
            season: "2024",
          },
        ],
      },
      isLoading: false,
      error: null,
    });

    render(<LeagueDetail />);

    fireEvent.click(screen.getByRole("combobox", { name: "League" }));
    expect(
      screen.getByRole("option", { name: /Another League.*2024.*sleeper/i }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("option", { name: /Another League.*2024.*sleeper/i }),
    );

    expect(mocks.setLocation).toHaveBeenCalledWith("/leagues/league-2");
    expect(mocks.listLeagues.mock.calls[0][0].query.queryKey).toEqual([
      "clerk-user",
      "user-a",
      "/api/leagues",
    ]);
  });

  it("ignores a late team-selection response after navigating to another league and account", async () => {
    let resolveSelection: (value?: unknown) => void = () => {};
    mocks.selectTeam.mockReturnValue(
      new Promise((resolve) => {
        resolveSelection = resolve;
      }),
    );
    mocks.getLeagueOverview.mockImplementation((leagueId: string) => ({
      data:
        leagueId === "league-1"
          ? {
              ...leagueOverview,
              teams: [
                {
                  id: "team-1",
                  name: "Team One",
                  teamKey: "one",
                  managerName: "Manager",
                  source: "local",
                  isSelected: false,
                  ownershipVerified: false,
                },
                {
                  id: "team-2",
                  name: "Team Two",
                  teamKey: "two",
                  managerName: "Manager Two",
                  source: "local",
                  isSelected: false,
                  ownershipVerified: false,
                },
              ],
            }
          : {
              ...leagueOverview,
              league: {
                ...league,
                id: "league-2",
                name: "Another League",
                providerLeagueId: "local:league-2",
              },
              teams: [],
            },
      isLoading: false,
      error: null,
      refetch: mocks.refetchTeams,
    }));

    const view = render(<LeagueDetail />);
    fireEvent.click(screen.getByRole("button", { name: "Select Your Team" }));
    fireEvent.click(screen.getByText("Team Two"));
    fireEvent.click(screen.getByRole("button", { name: "Save Selection" }));
    await waitFor(() => expect(mocks.selectTeam).toHaveBeenCalledWith({
      leagueId: "league-1",
      data: { teamId: "team-2" },
    }));

    mocks.routeId = "league-2";
    mocks.auth.userId = "user-b";
    view.rerender(<LeagueDetail />);
    expect(screen.getByRole("heading", { name: "Another League" })).toBeTruthy();

    resolveSelection({ role: "owner", selectedTeamId: "team-2" });
    await waitFor(() => expect(mocks.selectTeam).toHaveBeenCalledTimes(1));
    expect(mocks.queryClient.invalidateQueries).not.toHaveBeenCalled();
    expect(screen.queryByText("Team selection was rejected")).toBeNull();
    expect(screen.getByRole("heading", { name: "Another League" })).toBeTruthy();
  });

  it("does not show Sleeper sync controls for local leagues", () => {
    render(<LeagueDetail />);

    expect(screen.getByText("Not synchronized")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sync Now" })).toBeNull();
  });

  it("keeps Sync Now busy while the sync mutation is pending", () => {
    mocks.getLeagueOverview.mockReturnValue({ data: sleeperLeagueOverview, isLoading: false, error: null });
    mocks.syncPending = true;
    render(<LeagueDetail />);

    const button = screen.getByRole("button", { name: "Syncing…" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
  });

  it("renders authenticated/provider sync errors without hiding league data", async () => {
    mocks.getLeagueOverview.mockReturnValue({ data: sleeperLeagueOverview, isLoading: false, error: null });
    mocks.syncLeague.mockRejectedValue({
      status: 422,
      data: { error: "Only Sleeper leagues support season synchronization" },
    });
    render(<LeagueDetail />);

    fireEvent.click(screen.getByRole("button", { name: "Sync Now" }));

    expect(
      await screen.findByText("Only Sleeper leagues support season synchronization"),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "The Historical League" })).toBeTruthy();
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalled();
  });

  it("shows team loading errors with a retry action", () => {
    mocks.getLeagueOverview.mockReturnValue({
      data: sleeperLeagueOverview,
      isLoading: false,
      error: { data: { error: "Teams are temporarily unavailable" } },
      refetch: mocks.refetchTeams,
    });
    render(<LeagueDetail />);
    fireEvent.click(screen.getByRole("button", { name: "Select Your Team" }));

    expect(screen.getByText("Teams are temporarily unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetchTeams).toHaveBeenCalledTimes(1);
  });

  it("persists a team preference and invalidates the generated detail key", async () => {
    const selectedLeague = {
      ...league,
      access: {
        ...league.access,
        selectedTeamId: "team-1",
        selectedTeam: {
          id: "team-1",
          name: "Team One",
          teamKey: "one",
          managerName: "Manager",
          source: "local" as const,
          isSelected: true,
          ownershipVerified: false,
        },
      },
    };
    mocks.getLeagueOverview.mockReturnValue({
      data: {
        ...leagueOverview,
        league: selectedLeague,
        teams: [
          {
            id: "team-1",
            name: "Team One",
            teamKey: "one",
            managerName: "Manager",
            source: "local",
            isSelected: true,
            ownershipVerified: false,
          },
          {
            id: "team-2",
            name: "Team Two",
            teamKey: "two",
            managerName: "Manager Two",
            source: "local",
            isSelected: false,
            ownershipVerified: false,
          },
        ],
      },
      isLoading: false,
      error: null,
      refetch: mocks.refetchTeams,
    });
    render(<LeagueDetail />);

    fireEvent.click(screen.getByRole("button", { name: "Change Team" }));
    fireEvent.click(screen.getByText("Team Two"));
    fireEvent.click(screen.getByRole("button", { name: "Save Selection" }));

    await waitFor(() => expect(mocks.selectTeam).toHaveBeenCalledWith({
      leagueId: "league-1",
      data: { teamId: "team-2" },
    }));
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["clerk-user", "user-a", "/api/leagues/league-1/overview"],
      exact: true,
    });
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["clerk-user", "user-a", "/api/leagues/league-1"],
      exact: true,
    });
  });

  it("shows server team-selection errors so the save button can retry", async () => {
    mocks.getLeagueOverview.mockReturnValue({
      data: {
        ...leagueOverview,
        teams: [{
          id: "team-1",
          name: "Team One",
          teamKey: "one",
          managerName: null,
          source: "local",
          isSelected: false,
          ownershipVerified: false,
        }],
      },
      isLoading: false,
      error: null,
      refetch: mocks.refetchTeams,
    });
    mocks.selectTeam.mockRejectedValue({ data: { error: "Team selection was rejected" } });
    render(<LeagueDetail />);

    fireEvent.click(screen.getByRole("button", { name: "Select Your Team" }));
    fireEvent.click(screen.getByText("Team One"));
    fireEvent.click(screen.getByRole("button", { name: "Save Selection" }));

    expect(await screen.findByText("Team selection was rejected")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Save Selection" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });
});

describe("Add League rendered states", () => {
  it("imports a historical settings-only local league with Choose later", async () => {
    localStorage.setItem(
      "draftiqu.leagues.v2",
      JSON.stringify([localSnapshot]),
    );
    render(<AddLeague />);

    fireEvent.click(screen.getByText("Local Redraft Library"));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByText("Select Local League")).toBeTruthy());

    fireEvent.click(screen.getByRole("combobox"));
    fireEvent.click(screen.getByText(/The Historical League/));
    fireEvent.click(screen.getByRole("button", { name: "Preview Import" }));
    await waitFor(() => expect(screen.getByText("Review League")).toBeTruthy());
    expect(screen.getByText("2025")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Looks Good" }));
    expect(screen.getByText("Choose later")).toBeTruthy();
    fireEvent.click(screen.getByText("Choose later"));
    fireEvent.click(screen.getByRole("button", { name: "Finalize Import" }));

    await waitFor(() => expect(mocks.importLeague).toHaveBeenCalled());
    expect(mocks.importLeague.mock.calls[0][0].data).not.toHaveProperty("selectedTeamKey");
    expect(mocks.importLeague.mock.calls[0][0].data).not.toHaveProperty("season");
  });

  it("shows malformed local storage without replacing the raw library", () => {
    const raw = "{not valid json";
    localStorage.setItem("draftiqu.leagues.v2", raw);
    render(<AddLeague />);

    fireEvent.click(screen.getByText("Local Redraft Library"));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText(/JSON is malformed/)).toBeTruthy();
    expect(screen.getByText(/saved library was not changed/i)).toBeTruthy();
    expect(localStorage.getItem("draftiqu.leagues.v2")).toBe(raw);
  });

  it("renders the server's preview error instead of only logging it", async () => {
    mocks.previewImport.mockRejectedValue({ data: { error: "Historical season is unavailable" } });
    render(<AddLeague />);

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Sleeper League ID"), {
      target: { value: "913330000000000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fetch League" }));

    expect(await screen.findByText("Historical season is unavailable")).toBeTruthy();
  });
});