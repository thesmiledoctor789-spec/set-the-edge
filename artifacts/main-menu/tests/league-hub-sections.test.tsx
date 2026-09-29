import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  auth: { userId: "user-a", isLoaded: true },
  listLeagues: vi.fn(),
}));

vi.mock("@clerk/react", () => ({
  useAuth: () => mocks.auth,
  useUser: () => ({ user: { id: "user_123" } }),
}));

vi.mock("@workspace/api-client-react", () => ({
  getListLeaguesQueryKey: () => ["/api/leagues"],
  getGetBackgroundLeagueSyncQueryKey: () => ["/api/leagues/background-sync"],
  useGetBackgroundLeagueSync: () => ({ data: undefined }),
  useListLeagues: (...args: unknown[]) => mocks.listLeagues(...args),
  useEvaluateLeagueTrade: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("@workspace/access", () => ({
  useEntitlements: () => ({ entitlements: { isFounder: false, isPremium: false }, isLoading: false }),
  UpgradePrompt: () => <div data-testid="upgrade-prompt" />
}));

import { LeagueSelector } from "@/components/leagues/LeagueSelector";
import { LeagueMatchupsTab } from "@/components/league/LeagueMatchupsTab";
import { LeagueOverviewTab } from "@/components/league/LeagueOverviewTab";
import { LeagueRostersTab } from "@/components/league/LeagueRostersTab";
import { LeagueSettingsDetails } from "@/components/league/LeagueSettingsDetails";
import { LeagueTradesTab } from "@/components/league/LeagueTradesTab";
import { LeagueWaiversTab } from "@/components/league/LeagueWaiversTab";
import type { LeagueOverview, LeagueWaiverHistory } from "@workspace/api-client-react";

const teamA = {
  id: "team-a",
  name: "Alpha Aces",
  teamKey: "alpha",
  managerName: "Alice",
  source: "sleeper",
  isSelected: true,
  ownershipVerified: false,
};

const teamB = {
  id: "team-b",
  name: "Beta Bench",
  teamKey: "beta",
  managerName: null,
  source: "sleeper",
  isSelected: false,
  ownershipVerified: false,
};

const league = {
  id: "league-1",
  name: "Read Layer League",
  provider: "sleeper",
  providerLeagueId: "sleeper-1",
  season: "2025",
  status: "SYNCED",
  teamCount: 10,
  settings: {
    scoringFormat: "Half PPR",
    pprValue: 0.5,
    values: {
      superflex: false,
      benchSpots: 6,
      rosterPositions: ["QB", "RB", "WR", "TE", "FLEX"],
    },
  },
  access: {
    role: "owner",
    selectedTeamId: "team-a",
    selectedTeam: teamA,
    ownershipVerified: false,
  },
  lastSuccessfulImport: null,
  sync: {
    lastSuccessfulSyncAt: "2025-09-01T00:01:00.000Z",
    lastAttempt: null,
    isStale: false,
    staleReason: null,
  },
};

const standingRows = [
  {
    id: "standing-a",
    teamId: "team-a",
    providerTeamId: "1",
    teamName: "Alpha Aces",
    managerName: "Alice",
    rank: null,
    wins: 3,
    losses: 1,
    ties: 0,
    pointsFor: 412.5,
    pointsAgainst: 390.25,
  },
  {
    id: "standing-b",
    teamId: "team-b",
    providerTeamId: "2",
    teamName: "Beta Bench",
    managerName: null,
    rank: 2,
    wins: 2,
    losses: 2,
    ties: 0,
    pointsFor: 401,
    pointsAgainst: 402,
  },
];

const matchups = [
  {
    id: "matchup-complete",
    season: 2025,
    week: 4,
    matchupId: "4-1",
    completionState: "COMPLETE",
    participants: [
      { teamId: "team-a", providerTeamId: "1", teamName: "Alpha Aces", points: 81.5, customPoints: null, score: 81.5 },
      { teamId: "team-b", providerTeamId: "2", teamName: "Beta Bench", points: 79.2, customPoints: null, score: 79.2 },
    ],
  },
  {
    id: "matchup-current",
    season: 2025,
    week: 5,
    matchupId: "5-1",
    completionState: "IN_PROGRESS",
    participants: [
      { teamId: "team-a", providerTeamId: "1", teamName: "Alpha Aces", points: 100, customPoints: null, score: 100 },
      { teamId: "team-b", providerTeamId: "2", teamName: "Beta Bench", points: 97, customPoints: null, score: 97 },
    ],
  },
  {
    id: "matchup-scheduled",
    season: 2025,
    week: 6,
    matchupId: "6-1",
    completionState: "SCHEDULED",
    participants: [
      { teamId: "team-a", providerTeamId: "1", teamName: "Alpha Aces", points: null, customPoints: null, score: null },
      { teamId: "team-b", providerTeamId: "2", teamName: "Beta Bench", points: null, customPoints: null, score: null },
    ],
  },
  {
    id: "matchup-unknown",
    season: 2025,
    week: 7,
    matchupId: "7-1",
    completionState: "UNKNOWN",
    participants: [
      { teamId: "team-a", providerTeamId: "1", teamName: "Alpha Aces", points: 1, customPoints: null, score: 1 },
      { teamId: "team-b", providerTeamId: "2", teamName: "Beta Bench", points: 2, customPoints: null, score: 2 },
    ],
  },
];

const roster = {
  teamId: "team-a",
  snapshotId: "snapshot-1",
  capturedAt: "2025-09-01T00:01:00.000Z",
  scoringPeriod: 5,
  source: "sleeper",
  slots: [
    { slotIndex: 0, slotName: "QB", slotStatus: "STARTER", providerPlayerId: "player-start", playerId: "player-start" },
    { slotIndex: 1, slotName: "RB", slotStatus: "EMPTY", providerPlayerId: null, playerId: null },
    { slotIndex: 2, slotName: "WR", slotStatus: "STARTER", providerPlayerId: "provider-unresolved", playerId: null },
  ],
  players: [
    {
      id: "player-start",
      canonicalPlayerId: "canonical-start",
      providerPlayerId: "player-start",
      displayName: "Starter QB",
      position: "QB",
      nflTeam: "DRAFT",
      rosterStatus: "STARTER",
      lineupStatus: "QB",
      resolutionStatus: "RESOLVED",
    },
    {
      id: "player-bench",
      canonicalPlayerId: "canonical-bench",
      providerPlayerId: "player-bench",
      displayName: "Bench Runner",
      position: "RB",
      nflTeam: "DRAFT",
      rosterStatus: "BENCH",
      lineupStatus: null,
      resolutionStatus: "RESOLVED",
    },
    {
      id: "player-bench-unresolved",
      canonicalPlayerId: null,
      providerPlayerId: "provider-bench-unresolved",
      displayName: null,
      position: null,
      nflTeam: null,
      rosterStatus: "BENCH",
      lineupStatus: null,
      resolutionStatus: "UNRESOLVED",
    },
    {
      id: "player-ir",
      canonicalPlayerId: "canonical-ir",
      providerPlayerId: "player-ir",
      displayName: "IR Receiver",
      position: "WR",
      nflTeam: "DRAFT",
      rosterStatus: "IR",
      lineupStatus: null,
      resolutionStatus: "RESOLVED",
    },
    {
      id: "player-taxi",
      canonicalPlayerId: "canonical-taxi",
      providerPlayerId: "player-taxi",
      displayName: "Taxi Tight End",
      position: "TE",
      nflTeam: "DRAFT",
      rosterStatus: "TAXI",
      lineupStatus: null,
      resolutionStatus: "RESOLVED",
    },
    {
      id: "player-unknown",
      canonicalPlayerId: null,
      providerPlayerId: "player-unknown",
      displayName: "Mystery Player",
      position: null,
      nflTeam: null,
      rosterStatus: "UNKNOWN",
      lineupStatus: null,
      resolutionStatus: "UNRESOLVED",
    },
  ],
};

function makeOverview(overrides: Record<string, unknown> = {}) {
  return {
    league,
    teams: [teamA, teamB],
    observedWeek: 5,
    standings: { rankSource: "PROVIDER", rows: standingRows },
    matchups,
    rosters: [roster],
    ...overrides,
  } as never;
}

function getTeamSummary() {
  const summary = screen
    .getByRole("heading", { name: "Your Team" })
    .closest("div.rounded-xl");
  if (!summary) {
    throw new Error("The selected-team summary panel was not rendered");
  }
  return summary;
}

beforeEach(() => {
  mocks.auth.userId = "user-a";
  mocks.auth.isLoaded = true;
  mocks.listLeagues.mockReset();
  mocks.listLeagues.mockReturnValue({
    data: {
      leagues: [
        {
          id: "league-1",
          name: "Read Layer League",
          provider: "sleeper",
          season: "2025",
        },
        {
          id: "league-2",
          name: "Local Archive",
          provider: "local",
          season: "2024",
        },
      ],
    },
    isLoading: false,
  });
});

afterEach(() => {
  cleanup();
});

describe("League selector", () => {
  it("shows a retry instead of an empty selector after a failed list request", () => {
    const refetch = vi.fn();
    mocks.listLeagues.mockReturnValue({
      data: undefined, isLoading: true, error: new Error("Network error"), refetch, isFetching: false,
    });
    render(<LeagueSelector />);
    expect(screen.getByRole("alert").textContent).toContain("Could not load leagues");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("loads account-scoped leagues and includes provider context in each option", () => {
    const onValueChange = vi.fn();
    render(
      <LeagueSelector
        value="league-1"
        onValueChange={onValueChange}
      />,
    );

    expect(mocks.listLeagues.mock.calls[0][0].query.queryKey).toEqual([
      "clerk-user",
      "user-a",
      "/api/leagues",
    ]);
    fireEvent.click(screen.getByRole("combobox", { name: "League" }));

    expect(screen.getByRole("option", { name: /Read Layer League.*2025.*sleeper/i })).toBeTruthy();
    const localOption = screen.getByRole("option", { name: /Local Archive.*2024.*local/i });
    expect(localOption).toBeTruthy();
    fireEvent.click(localOption);
    expect(onValueChange).toHaveBeenCalledWith("league-2");
  });
});

describe("League overview sections", () => {
  it("shows a selected team summary and the clear no-team state", () => {
    const view = render(
      <LeagueOverviewTab overview={makeOverview()} onChangeTeam={vi.fn()} />,
    );

    expect(
      within(getTeamSummary()).getByRole("heading", { name: "Alpha Aces" }),
    ).toBeTruthy();
    expect(within(getTeamSummary()).getByText(/Unverified Preferences/i)).toBeTruthy();
    expect(within(getTeamSummary()).getByText(/3-1/)).toBeTruthy();

    view.rerender(
      <LeagueOverviewTab
        overview={makeOverview({
          league: {
            ...league,
            access: {
              ...league.access,
              selectedTeamId: null,
              selectedTeam: null,
            },
          },
        })}
        onChangeTeam={vi.fn()}
      />,
    );
    expect(screen.getByText(/No team has been linked/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Select Your Team/i })).toBeTruthy();
  });

  it("updates the team summary when the selected preference changes", () => {
    const view = render(
      <LeagueOverviewTab overview={makeOverview()} onChangeTeam={vi.fn()} />,
    );
    expect(
      within(getTeamSummary()).getByRole("heading", { name: "Alpha Aces" }),
    ).toBeTruthy();

    view.rerender(
      <LeagueOverviewTab
        overview={makeOverview({
          league: {
            ...league,
            access: {
              ...league.access,
              selectedTeamId: "team-b",
              selectedTeam: teamB,
            },
          },
        })}
        onChangeTeam={vi.fn()}
      />,
    );
    expect(
      within(getTeamSummary()).getByRole("heading", { name: "Beta Bench" }),
    ).toBeTruthy();
    expect(within(getTeamSummary()).queryByText(/Unverified Preferences/i)).toBeTruthy();
  });

  it("keeps standings rows with missing rank, highlights the selected team, and leaves ownerless teams ownerless", () => {
    const { container } = render(
      <LeagueOverviewTab overview={makeOverview()} onChangeTeam={vi.fn()} />,
    );

    const standingsTable = screen.getByRole("table");
    const selectedStanding = within(standingsTable)
      .getByText("Alpha Aces")
      .closest("tr");
    expect(selectedStanding).toBeTruthy();
    expect(selectedStanding?.className).toContain("bg-primary/5");
    expect(selectedStanding?.textContent).toContain("-");

    const ownerlessStanding = within(standingsTable)
      .getByText("Beta Bench")
      .closest("tr");
    expect(ownerlessStanding?.textContent).toContain("Beta Bench");
    expect(ownerlessStanding?.textContent).not.toContain("Unknown");
    expect(within(standingsTable).getByRole("columnheader", { name: "PF" })).toBeTruthy();
    expect(within(standingsTable).getByRole("columnheader", { name: "PA" })).toBeTruthy();
    expect(within(selectedStanding!).getByText("412.50", { exact: true })).toBeTruthy();
    expect(within(selectedStanding!).getByText("390.25", { exact: true })).toBeTruthy();
    expect(within(container).getAllByRole("row").length).toBe(3);
  });

  it("renders current, recent, next, and roster preview sections from the overview", () => {
    render(
      <LeagueOverviewTab overview={makeOverview()} onChangeTeam={vi.fn()} />,
    );

    expect(screen.getByText(/Latest available/i)).toBeTruthy();
    expect(screen.getByText(/Recent/i)).toBeTruthy();
    expect(screen.getByText(/Next/i)).toBeTruthy();
    expect(screen.getByText(/Roster Preview/i)).toBeTruthy();
    expect(screen.getByText("Starter QB")).toBeTruthy();
  });

  it("keeps a missing observed-week matchup empty while retaining unknown history and the next available week", () => {
    const unknownPast = {
      ...matchups[0],
      id: "unknown-past",
      week: 4,
      completionState: "UNKNOWN",
      participants: matchups[0].participants.map(participant => ({
        ...participant,
        score: 120,
        points: 120,
      })),
    };
    const next = {
      ...matchups[2],
      id: "next-available",
      week: 6,
    };
    render(
      <LeagueOverviewTab
        overview={makeOverview({ matchups: [unknownPast, next] })}
        onChangeTeam={vi.fn()}
      />,
    );

    expect(screen.getByText("No persisted matchup available for Week 5.")).toBeTruthy();
    expect(screen.getByText("Week 6 (Next)", { exact: true })).toBeTruthy();
    const recentMatches = screen
      .getByRole("heading", { name: "Recent Matches" })
      .closest("div.flex.flex-col.gap-4");
    expect(recentMatches).toBeTruthy();
    expect(within(recentMatches as HTMLElement).getByText("Week 4", { exact: true })).toBeTruthy();
    expect(within(recentMatches as HTMLElement).queryByText("W", { exact: true })).toBeNull();
    expect(within(recentMatches as HTMLElement).queryByText("L", { exact: true })).toBeNull();
  });

  it("does not add a fake sync configuration action for an imported local league", () => {
    render(
      <LeagueOverviewTab
        overview={makeOverview({
          league: {
            ...league,
            provider: "local",
            status: "IMPORTED",
          },
        })}
        onChangeTeam={vi.fn()}
      />,
    );

    expect(screen.getByText(/Automatic season synchronization is not available/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Configure Sync/i })).toBeNull();
  });
});

describe("League settings details", () => {
  it("renders unusual starting positions and a nested TE bonus, not a top-level bonus", () => {
    render(
      <LeagueSettingsDetails
        league={{
          ...league,
          settings: {
            ...league.settings,
            pprValue: 1,
            superflex: true,
            qbSlots: 2,
            rbSlots: 2,
            wrSlots: 3,
            teSlots: 1,
            flexSlots: 1,
            benchSpots: 8,
            values: {
              ...league.settings.values,
              rosterPositions: ["QB", "RB", "WR", "TE", "SUPER_FLEX", "REC_FLEX"],
              bonus_rec_te: 99,
              scoringSettings: {
                bonus_rec_te: "1.25",
                passing_td: 4,
              },
            },
          },
        } as never}
      />,
    );

    const startingLineup = screen.getByText("Starting lineup", { exact: true }).parentElement;
    expect(startingLineup?.textContent).toContain("SUPER_FLEX");
    expect(startingLineup?.textContent).toContain("REC_FLEX");
    expect(screen.getByText("PPR", { exact: true }).parentElement?.textContent).toContain("1");
    expect(screen.getByText("Superflex", { exact: true }).parentElement?.textContent).toContain("Yes");
    expect(screen.getByText("Bench size", { exact: true }).parentElement?.textContent).toContain("8");
    expect(screen.getByText("TE reception bonus", { exact: true }).parentElement?.textContent).toContain("1.25");
    expect(screen.queryByText("99", { exact: true })).toBeNull();
  });

  it("omits TE premium when neither normalized scoring settings nor a guarded nested value provides it", () => {
    render(
      <LeagueSettingsDetails
        league={{
          ...league,
          settings: {
            ...league.settings,
            values: {
              ...league.settings.values,
              bonus_rec_te: 9,
              scoringSettings: { bonus_rec_rb: 0.5 },
            },
          },
        } as never}
      />,
    );

    expect(screen.queryByText("TE reception bonus", { exact: true })).toBeNull();
    expect(screen.queryByText("9", { exact: true })).toBeNull();
  });
});

describe("League matchup states", () => {
  it("only assigns outcomes to COMPLETE matchups", () => {
    render(<LeagueMatchupsTab overview={makeOverview()} />);

    const week = screen.getByRole("combobox", { name: "Fantasy week" });
    for (const [value, state] of [["4", "COMPLETE"], ["5", "IN_PROGRESS"], ["6", "SCHEDULED"], ["7", "UNKNOWN"]] as const) {
      fireEvent.change(week, { target: { value } });
      const expand = screen.getByRole("button", { name: /show matchup details/i });
      fireEvent.click(expand);
      expect(screen.getByText(new RegExp(`Raw provider status: ${state}`))).toBeTruthy();
      if (state === "COMPLETE") {
        expect(screen.getAllByText("W", { exact: true })).toHaveLength(1);
        expect(screen.getAllByText("L", { exact: true })).toHaveLength(1);
      } else {
        expect(screen.queryByText("W", { exact: true })).toBeNull();
        expect(screen.queryByText("L", { exact: true })).toBeNull();
      }
    }
    expect(screen.queryByText("BYE", { exact: true })).toBeNull();
  });

  it("renders an explicit missing-matchup state", () => {
    render(
      <LeagueMatchupsTab
        overview={makeOverview({ matchups: [] })}
      />,
    );
    expect(screen.getByText(/No Matchups Available/i)).toBeTruthy();
  });
});

describe("League roster sections", () => {
  it("preserves ordered starter and empty slots and exposes unresolved provider IDs", () => {
    const { container } = render(
      <LeagueRostersTab overview={makeOverview()} />,
    );
    const content = container.textContent ?? "";
    expect(content.indexOf("Starter QB")).toBeGreaterThanOrEqual(0);
    expect(content.indexOf("Empty")).toBeGreaterThan(content.indexOf("Starter QB"));
    expect(content.indexOf("provider-unresolved")).toBeGreaterThan(content.indexOf("Empty"));
  });

  it("groups bench, IR, taxi, and unknown roster statuses without dropping players", () => {
    render(<LeagueRostersTab overview={makeOverview()} />);

    expect(screen.getByText("Bench Runner")).toBeTruthy();
    expect(screen.getByText("IR Receiver")).toBeTruthy();
    expect(screen.getByText("Taxi Tight End")).toBeTruthy();
    expect(screen.getByText("Mystery Player")).toBeTruthy();
    const unresolved = screen.getByText(/Unresolved player · provider-bench-unresolved/i);
    fireEvent.click(unresolved);
    expect(screen.getByText(/Provider player ID: provider-bench-unresolved/i)).toBeTruthy();
    expect(screen.getByText("Bench", { exact: true })).toBeTruthy();
    expect(screen.getByText("Injured Reserve", { exact: true })).toBeTruthy();
    expect(screen.getByText("Taxi Squad", { exact: true })).toBeTruthy();
    expect(screen.getByText(/Unassigned/)).toBeTruthy();
  });

  it("explains when the latest roster snapshot is missing", () => {
    render(
      <LeagueRostersTab overview={makeOverview({ rosters: [] })} />,
    );
    expect(screen.getByText(/No Rosters Available/i)).toBeTruthy();
  });
});

describe("League trades tab", () => {
  const tradeHistory = {
    availability: "AVAILABLE",
    capturedAt: "2025-09-01T00:01:00.000Z",
    marketValueSnapshotFreshness: {
      isStale: true,
      providerValueAsOf: "2025-08-31T00:01:00.000Z",
    },
    trades: [
      {
        // Older trade
        id: "trade-2",
        occurredAt: "2025-08-15T10:00:00.000Z",
        week: null,
        status: "COMPLETE",
        teams: [
          {
            teamId: "team-a",
            providerTeamId: "1",
            teamName: "Alpha Aces",
            sent: [],
            received: [
              {
                kind: "PLAYER",
                providerPlayerId: "player-2",
                displayName: null,
                marketValueStatus: "UNRESOLVED",
              },
            ],
          },
          {
            teamId: null,
            providerTeamId: "3",
            teamName: null,
            sent: [
              {
                kind: "PLAYER",
                providerPlayerId: "player-2",
                displayName: null,
                marketValueStatus: "UNRESOLVED",
              },
            ],
            received: [],
          },
        ],
        warnings: ["Some warning"],
      },
      {
        // Newer trade, should be first
        id: "trade-1",
        occurredAt: "2025-08-30T10:00:00.000Z",
        week: 4,
        status: "PROPOSED",
        teams: [
          {
            teamId: "team-a",
            providerTeamId: "1",
            teamName: "Alpha Aces",
            sent: [
              {
                kind: "PLAYER",
                providerPlayerId: "player-1",
                canonicalPlayerId: "canonical-1",
                displayName: "Player One",
                position: "WR",
                marketValueStatus: "VALUE",
                marketValue: 100,
              },
            ],
            received: [
              {
                kind: "DRAFT_PICK",
                season: null,
                round: null,
                originalTeamName: null,
                originalProviderTeamId: "2",
              },
            ],
          },
          {
            teamId: "team-b",
            providerTeamId: "2",
            teamName: "Beta Bench",
            sent: [
              {
                kind: "DRAFT_PICK",
                season: null,
                round: null,
                originalTeamName: null,
                originalProviderTeamId: "2",
              },
            ],
            received: [
              {
                kind: "PLAYER",
                providerPlayerId: "player-1",
                canonicalPlayerId: "canonical-1",
                displayName: "Player One",
                position: "WR",
                marketValueStatus: "VALUE",
                marketValue: 100,
              },
            ],
          },
        ],
      },
      {
        // Trade missing occurredAt, should sort last safely
        id: "trade-3",
        occurredAt: null,
        week: null,
        status: "COMPLETE",
        teams: [],
      }
    ],
  };

  it("renders a list of trades newest first and allows filtering", () => {
    render(<LeagueTradesTab overview={makeOverview({ tradeHistory })} />);

    expect(screen.getByText(/3 trades recorded/i)).toBeTruthy();
    expect(screen.getByText(/Player One/)).toBeTruthy();
    expect(screen.getAllByText(/Unknown season Round Unknown Pick/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Player player-2/)).toBeTruthy();
    
    // Check newest first sorting
    const tradeArticles = screen.getAllByRole("article");
    expect(tradeArticles[0].getAttribute("data-testid")).toBe("trade-trade-1"); // Newest
    expect(tradeArticles[1].getAttribute("data-testid")).toBe("trade-trade-2"); // Older
    expect(tradeArticles[2].getAttribute("data-testid")).toBe("trade-trade-3"); // No date

    // Check your trade badge on trade-1
    const trade1 = screen.getByTestId("trade-trade-1");
    expect(within(trade1).getByText("Your trade")).toBeTruthy();
    expect(within(trade1).getByText("PROPOSED")).toBeTruthy();

    // Team Filter
    const teamFilter = screen.getByTestId("filter-team");
    fireEvent.change(teamFilter, { target: { value: "team-b" } });
    
    // Trade 1 is shown (team-b is involved)
    expect(screen.queryByTestId("trade-trade-1")).toBeTruthy();
    // Trade 2 is hidden (team-b is not involved)
    expect(screen.queryByTestId("trade-trade-2")).toBeNull();

    // Week Filter
    fireEvent.change(teamFilter, { target: { value: "ALL" } });
    const weekFilter = screen.getByTestId("filter-week");
    fireEvent.change(weekFilter, { target: { value: "4" } });
    
    expect(screen.queryByTestId("trade-trade-1")).toBeTruthy();
    expect(screen.queryByTestId("trade-trade-2")).toBeNull();
  });

  it("expands to show details, empty neutral wording, and missing fallbacks", () => {
    render(<LeagueTradesTab overview={makeOverview({ tradeHistory })} />);
    
    const expandBtn1 = screen.getByTestId("expand-trade-trade-1");
    fireEvent.click(expandBtn1);
    const details1 = document.getElementById("trade-details-trade-1");
    
    expect(within(details1!).getAllByText("$100").length).toBeGreaterThan(0);
    expect(within(details1!).getAllByText(/Origin: 2/).length).toBeGreaterThan(0);
    expect(within(details1!).getByText("Transaction ID: trade-1")).toBeTruthy();
    
    const expandBtn2 = screen.getByTestId("expand-trade-trade-2");
    fireEvent.click(expandBtn2);
    const details2 = document.getElementById("trade-details-trade-2");
    
    expect(within(details2!).getByText("No sent assets recorded")).toBeTruthy();
    expect(within(details2!).getByText("No received assets recorded")).toBeTruthy();
  });

  it("resets context filters when league changes", () => {
    const { rerender } = render(<LeagueTradesTab overview={makeOverview({ tradeHistory })} />);
    const teamFilter = screen.getByTestId("filter-team") as HTMLSelectElement;
    fireEvent.change(teamFilter, { target: { value: "team-b" } });
    expect(teamFilter.value).toBe("team-b");
    
    // Rerender with a different league ID
    const newOverview = makeOverview({
      league: { ...league, id: "league-2" },
      tradeHistory
    });
    rerender(<LeagueTradesTab overview={newOverview} />);
    
    const teamFilterUpdated = screen.getByTestId("filter-team") as HTMLSelectElement;
    expect(teamFilterUpdated.value).toBe("ALL");
  });

  it("shows an empty state with explicit sync metadata when trades are unavailable", () => {
    render(
      <LeagueTradesTab
        overview={makeOverview({
          tradeHistory: { 
            availability: "UNAVAILABLE", 
            trades: [],
            capturedAt: "2025-09-01T00:01:00.000Z",
            marketValueSnapshotFreshness: { providerValueAsOf: "2025-08-31T00:01:00.000Z" }
          },
        })}
      />,
    );
    expect(screen.getByText(/No Trade History Available/i)).toBeTruthy();
    expect(screen.getByText(/Trades snapshot captured:/)).toBeTruthy();
  });

  it("shows explicitly stale sync notices in the available path as well", () => {
    render(<LeagueTradesTab overview={makeOverview({ tradeHistory })} />);
    expect(screen.getByText(/Trades snapshot captured:/)).toBeTruthy();
  });
});


describe("League waivers tab", () => {
  const waiverHistory: LeagueWaiverHistory = {
    availability: "AVAILABLE",
    capturedAt: "2025-09-01T00:01:00.000Z",
    marketValueSnapshotFreshness: {
      providerValueAsOf: "2025-08-31T00:01:00.000Z",
      retrievedAt: "2025-08-31T00:01:00.000Z",
      lastObservedAt: "2025-08-31T00:01:00.000Z"
    },
    transactions: [
      {
        id: "tx-1",
        occurredAt: "2025-08-30T10:00:00.000Z",
        week: 4,
        status: "COMPLETE",
        type: "WAIVER",
        providerType: "waiver",
        waiverBid: 15,
        teams: [
          {
            teamId: "team-a",
            providerTeamId: "1",
            teamName: "Alpha Aces",
            added: [
              {
                kind: "PLAYER",
                providerPlayerId: "player-1",
                canonicalPlayerId: "canonical-1",
                displayName: "Player One",
                position: "WR",
                marketValueStatus: "VALUE",
                marketValue: 100,
              }
            ],
            dropped: [
              {
                kind: "PLAYER",
                providerPlayerId: "player-drop",
                canonicalPlayerId: "canonical-drop",
                displayName: "Player Drop",
                position: "RB",
                marketValueStatus: "VALUE",
                marketValue: 10,
              }
            ]
          }
        ],
        warnings: []
      },
      {
        id: "tx-2",
        occurredAt: "2025-08-15T10:00:00.000Z",
        week: 2,
        status: "COMPLETE",
        type: "FREE_AGENT",
        providerType: "free_agent",
        waiverBid: 0,
        teams: [
          {
            teamId: "team-b",
            providerTeamId: "2",
            teamName: "Beta Bench",
            added: [
              {
                kind: "PLAYER",
                providerPlayerId: "player-2",
                canonicalPlayerId: null,
                displayName: null,
                position: null,
                marketValueStatus: "UNRESOLVED"
              },
              {
                kind: "PLAYER",
                providerPlayerId: "player-3",
                canonicalPlayerId: "canonical-3",
                displayName: "Missing Value Player",
                position: "WR",
                marketValueStatus: "UNAVAILABLE"
              }
            ],
            dropped: []
          }
        ],
        warnings: []
      },
      {
        id: "tx-3",
        occurredAt: "2025-08-20T10:00:00.000Z",
        week: 3,
        status: "FAILED",
        type: "DROP",
        providerType: "drop",
        waiverBid: null,
        teams: [
          {
            teamId: "team-a",
            providerTeamId: "1",
            teamName: "Alpha Aces",
            added: [],
            dropped: [
              {
                kind: "PLAYER",
                providerPlayerId: "player-kicker",
                canonicalPlayerId: "canonical-kicker",
                displayName: "Kicker",
                position: "K",
                marketValueStatus: "EXCLUDED_POSITION"
              },
              {
                kind: "PLAYER",
                providerPlayerId: "player-non-factor",
                canonicalPlayerId: "canonical-non-factor",
                displayName: "Non Factor",
                position: "QB",
                marketValueStatus: "NON_FACTOR"
              }
            ]
          }
        ],
        warnings: []
      },
      {
        id: "tx-4",
        occurredAt: null,
        week: null,
        status: "PENDING",
        type: "UNKNOWN",
        providerType: "custom_unknown",
        waiverBid: null,
        teams: [
          {
            teamId: null,
            providerTeamId: "3",
            teamName: null,
            added: [],
            dropped: []
          }
        ],
        warnings: []
      }
    ]
  };

  it("renders a list of transactions newest first and allows filtering without losing selected-team context", () => {
    const overview = makeOverview({ waiverHistory }) as unknown as LeagueOverview;
    render(<LeagueWaiversTab overview={overview} />);

    expect(screen.getByText(/4 transactions recorded/i)).toBeTruthy();
    expect(screen.getByText(/not historical transaction-day values/i)).toBeTruthy();
    
    // Check newest first sorting
    const articles = screen.getAllByRole("article");
    expect(articles[0].getAttribute("data-testid")).toBe("transaction-tx-1"); // Newest with date
    expect(articles[1].getAttribute("data-testid")).toBe("transaction-tx-3"); // Middle
    expect(articles[2].getAttribute("data-testid")).toBe("transaction-tx-2"); // Oldest
    expect(articles[3].getAttribute("data-testid")).toBe("transaction-tx-4"); // No date

    // Check your transaction badge on tx-1 (team-a)
    const tx1 = screen.getByTestId("transaction-tx-1");
    expect(within(tx1).getByText("Your transaction")).toBeTruthy();
    expect(within(tx1).getByText("Waiver Claim")).toBeTruthy();
    expect(within(tx1).getByText("Waiver Bid: $15")).toBeTruthy();

    // Check FAAB 0 on tx-2
    const tx2 = screen.getByTestId("transaction-tx-2");
    expect(within(tx2).getByText("Waiver Bid: $0")).toBeTruthy();

    // Team Filter
    const teamFilter = screen.getByTestId("filter-team");
    fireEvent.change(teamFilter, { target: { value: "team-a" } });
    
    // Filter does not save context, we should still see "Your transaction"
    expect(screen.getByTestId("transaction-tx-1")).toBeTruthy();
    expect(within(screen.getByTestId("transaction-tx-1")).getByText("Your transaction")).toBeTruthy();
    expect(screen.queryByTestId("transaction-tx-2")).toBeNull();

    // Week Filter
    fireEvent.change(teamFilter, { target: { value: "ALL" } });
    const weekFilter = screen.getByTestId("filter-week");
    fireEvent.change(weekFilter, { target: { value: "3" } });
    
    expect(screen.queryByTestId("transaction-tx-1")).toBeNull();
    expect(screen.queryByTestId("transaction-tx-3")).toBeTruthy();
  });

  it("expands to show details, pure add, pure drop, add/drop, missing fallbacks and statuses", () => {
    const overview = makeOverview({ waiverHistory }) as unknown as LeagueOverview;
    render(<LeagueWaiversTab overview={overview} />);
    
    // tx-1: Add/Drop (Complete)
    const expandBtn1 = screen.getByTestId("expand-transaction-tx-1");
    fireEvent.click(expandBtn1);
    const details1 = document.getElementById("transaction-details-tx-1");
    
    expect(within(details1!).getAllByText("$100").length).toBeGreaterThan(0);
    expect(within(details1!).getAllByText("$10").length).toBeGreaterThan(0);
    expect(within(details1!).getByText("Added")).toBeTruthy();
    expect(within(details1!).getByText("Dropped")).toBeTruthy();
    
    // tx-2: Pure Add with missing/unresolved identity (Complete)
    const expandBtn2 = screen.getByTestId("expand-transaction-tx-2");
    fireEvent.click(expandBtn2);
    const details2 = document.getElementById("transaction-details-tx-2");
    expect(within(details2!).getByText("Added")).toBeTruthy();
    expect(within(details2!).queryByText("Dropped")).toBeNull();
    expect(within(details2!).getByText("Identity unresolved")).toBeTruthy();
    expect(within(details2!).getByText("Unavailable")).toBeTruthy();
    
    // tx-3: Pure Drop with EXCLUDED and NON_FACTOR (Failed)
    const tx3Card = screen.getByTestId("transaction-tx-3");
    expect(within(tx3Card).getByText("Claim failed; no completed acquisition/release.")).toBeTruthy();
    const expandBtn3 = screen.getByTestId("expand-transaction-tx-3");
    fireEvent.click(expandBtn3);
    const details3 = document.getElementById("transaction-details-tx-3");
    expect(within(details3!).queryByText("Added")).toBeNull();
    expect(within(details3!).getByText("Requested drop")).toBeTruthy();
    expect(within(details3!).getByText("Excluded (K/DEF)")).toBeTruthy();
    expect(within(details3!).getByText(/Non-factor/i)).toBeTruthy();
    
    // tx-4: Unknown empty (Pending)
    const tx4Card = screen.getByTestId("transaction-tx-4");
    expect(within(tx4Card).getByText("Not completed; listed moves were not confirmed.")).toBeTruthy();
    const expandBtn4 = screen.getByTestId("expand-transaction-tx-4");
    fireEvent.click(expandBtn4);
    const details4 = document.getElementById("transaction-details-tx-4");
    expect(within(details4!).getByText("No player movements recorded.")).toBeTruthy();
    expect(within(details4!).getByText("Raw type: custom_unknown")).toBeTruthy();
  });

  it("resets context filters when league changes", () => {
    const overview = makeOverview({ waiverHistory }) as unknown as LeagueOverview;
    const { rerender } = render(<LeagueWaiversTab overview={overview} />);
    const teamFilter = screen.getByTestId("filter-team") as HTMLSelectElement;
    fireEvent.change(teamFilter, { target: { value: "team-b" } });
    expect(teamFilter.value).toBe("team-b");
    
    const newOverview = makeOverview({
      league: { ...overview.league, id: "league-2" },
      waiverHistory
    }) as unknown as LeagueOverview;
    rerender(<LeagueWaiversTab overview={newOverview} />);
    
    const teamFilterUpdated = screen.getByTestId("filter-team") as HTMLSelectElement;
    expect(teamFilterUpdated.value).toBe("ALL");
  });

  it("shows an empty state with explicit sync metadata when waivers are unavailable", () => {
    const overview = makeOverview({
      waiverHistory: { 
        availability: "UNAVAILABLE", 
        transactions: [],
        capturedAt: "2025-09-01T00:01:00.000Z",
        marketValueSnapshotFreshness: { 
          providerValueAsOf: "2025-08-31T00:01:00.000Z",
          retrievedAt: "2025-08-31T00:01:00.000Z",
          lastObservedAt: "2025-08-31T00:01:00.000Z"
        }
      },
    }) as unknown as LeagueOverview;
    render(<LeagueWaiversTab overview={overview} />);
    
    expect(screen.getByText(/Transaction History Unavailable/i)).toBeTruthy();
    expect(screen.getByText(/Waivers snapshot captured:/)).toBeTruthy();
  });
});
