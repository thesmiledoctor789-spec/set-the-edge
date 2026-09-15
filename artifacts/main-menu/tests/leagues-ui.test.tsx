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
  getLeague: vi.fn(),
  listTeams: vi.fn(),
  selectTeam: vi.fn(),
  previewImport: vi.fn(),
  importLeague: vi.fn(),
  setLocation: vi.fn(),
  refetchTeams: vi.fn(),
  queryClient: { invalidateQueries: vi.fn(() => Promise.resolve()) },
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
  useRoute: () => [true, { id: "league-1" }],
  useLocation: () => ["/", mocks.setLocation],
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => mocks.queryClient,
}));

vi.mock("@workspace/api-client-react", () => ({
  getListLeaguesQueryKey: () => ["/api/leagues"],
  getGetLeagueQueryKey: (id: string) => [`/api/leagues/${id}`],
  getListLeagueTeamsQueryKey: (id: string) => [`/api/leagues/${id}/teams`],
  useListLeagues: (...args: unknown[]) => mocks.listLeagues(...args),
  useGetLeague: (...args: unknown[]) => mocks.getLeague(...args),
  useListLeagueTeams: (...args: unknown[]) => mocks.listTeams(...args),
  useSelectLeagueTeam: () => ({
    mutateAsync: mocks.selectTeam,
    isPending: false,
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

beforeEach(() => {
  mocks.auth.userId = "user-a";
  mocks.auth.isLoaded = true;
  mocks.listLeagues.mockReset();
  mocks.getLeague.mockReset();
  mocks.listTeams.mockReset();
  mocks.selectTeam.mockReset();
  mocks.previewImport.mockReset();
  mocks.importLeague.mockReset();
  mocks.setLocation.mockReset();
  mocks.refetchTeams.mockReset();
  mocks.queryClient.invalidateQueries.mockClear();
  localStorage.clear();

  mocks.listLeagues.mockReturnValue({
    data: { leagues: [] },
    isLoading: false,
    error: null,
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

    mocks.getLeague.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: { data: { error: "League not found" } },
    });
    view.rerender(<LeagueDetail />);
    expect(screen.getByRole("heading", { name: "League not found" })).toBeTruthy();
  });

  it("shows team loading errors with a retry action", () => {
    mocks.listTeams.mockReturnValue({
      data: undefined,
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
    mocks.getLeague.mockReturnValue({ data: selectedLeague, isLoading: false, error: null });
    mocks.listTeams.mockReturnValue({
      data: {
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
      queryKey: ["clerk-user", "user-a", "/api/leagues/league-1"],
      exact: true,
    });
  });

  it("shows server team-selection errors so the save button can retry", async () => {
    mocks.listTeams.mockReturnValue({
      data: {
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