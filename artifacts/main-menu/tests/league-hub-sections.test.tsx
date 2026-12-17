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
  customFetch: async () => ({}),
  getListRankingSetsQueryKey: () => ["/api/rankings/sets"],
  useListRankingSets: () => ({ data: undefined }),
  getListLeaguesQueryKey: () => ["/api/leagues"],
  getGetBackgroundLeagueSyncQueryKey: () => ["/api/leagues/background-sync"],
  useGetBackgroundLeagueSync: () => ({ data: undefined }),
  useListLeagues: (...args: unknown[]) => mocks.listLeagues(...args),
  useEvaluateLeagueTrade: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("@workspace/access", () => ({
  PremiumBadge: () => null,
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

  it("loads account-scoped leagues and shows only the league name in each option", () => {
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

    expect(screen.getByRole("option", { name: "Read Layer League" })).toBeTruthy();
    const localOption = screen.getByRole("option", { name: "Local Archive" });
    expect(localOption).toBeTruthy();
    fireEvent.click(localOption);
    expect(onValueChange).toHaveBeenCalledWith("league-2");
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

});
