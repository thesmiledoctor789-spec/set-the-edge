import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import {
  makeMarketValueAttempt,
  makeMarketValuesMetadata,
  makePowerRankingComponent,
  makePowerRankingTeam,
  makePowerRankingsResponse,
  makeReadinessResponse,
} from "./power-rankings-fixtures";

const mocks = vi.hoisted(() => ({
  auth: { userId: "user-a" as string | null, isLoaded: true },
  getPowerRankings: vi.fn(),
  syncMarketValues: vi.fn(),
  syncMarketValuesPending: false,
  getLeagueOverview: vi.fn(),
  listLeagues: vi.fn(),
  selectTeam: vi.fn(),
  syncLeague: vi.fn(),
  setLocation: vi.fn(),
  routeId: "league-1",
  routeTab: null as string | null,
  queryClient: {
    invalidateQueries: vi.fn(() => Promise.resolve()),
  },
}));

vi.mock("@clerk/react", () => ({
  useAuth: () => mocks.auth,
}));

vi.mock("wouter", () => ({
  useRoute: (pattern: string) => {
    if (pattern === "/leagues/:id/:tab") {
      return mocks.routeTab
        ? [true, { id: mocks.routeId, tab: mocks.routeTab }]
        : [false, undefined];
    }
    return mocks.routeTab
      ? [false, undefined]
      : [true, { id: mocks.routeId }];
  },
  useLocation: () => ["/", mocks.setLocation],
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
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => mocks.queryClient,
}));

vi.mock("@workspace/api-client-react", () => ({
  getGetPowerRankingsQueryKey: (leagueId: string) => [
    `/api/leagues/${leagueId}/power-rankings`,
  ],
  getGetLeagueMarketValuesQueryKey: (leagueId: string) => [
    `/api/leagues/${leagueId}/market-values`,
  ],
  getGetLeagueOverviewQueryKey: (leagueId: string) => [
    `/api/leagues/${leagueId}/overview`,
  ],
  getGetLeagueQueryKey: (leagueId: string) => [`/api/leagues/${leagueId}`],
  getListLeagueTeamsQueryKey: (leagueId: string) => [
    `/api/leagues/${leagueId}/teams`,
  ],
  getListLeaguesQueryKey: () => ["/api/leagues"],
  getGetLeagueSettingsQueryKey: (leagueId: string) => [
    `/api/leagues/${leagueId}/settings`,
  ],
  useGetPowerRankings: (...args: unknown[]) =>
    mocks.getPowerRankings(...args),
  useSyncLeagueMarketValues: () => ({
    mutateAsync: mocks.syncMarketValues,
    isPending: mocks.syncMarketValuesPending,
  }),
  useGetLeagueOverview: (...args: unknown[]) => mocks.getLeagueOverview(...args),
  useListLeagues: (...args: unknown[]) => mocks.listLeagues(...args),
  useSelectLeagueTeam: () => ({
    mutateAsync: mocks.selectTeam,
    isPending: false,
    reset: vi.fn(),
  }),
  useSyncLeague: () => ({
    mutateAsync: mocks.syncLeague,
    isPending: false,
    reset: vi.fn(),
  }),
}));

import { LeaguePowerRankingsTab } from "@/components/league/LeaguePowerRankingsTab";
import { LeagueAuthBoundary } from "@/components/leagues/LeagueAuthBoundary";
import { LeagueDetail } from "@/pages/LeagueDetail";

function makeOverview(
  leagueId = "league-1",
  selectedTeamId: string | null = "team-alpha",
) {
  return {
    league: {
      id: leagueId,
      name: leagueId === "league-1" ? "Analytics League" : "Second League",
      provider: "sleeper",
      providerLeagueId: `${leagueId}-provider`,
      season: "2025",
      status: "SYNCED",
      teamCount: 3,
      settings: {
        id: `${leagueId}-settings`,
        revision: 1,
        scoringFormat: "Half PPR",
        pprValue: 0.5,
        teamCount: 3,
        qbSlots: 1,
        rbSlots: 2,
        wrSlots: 2,
        teSlots: 1,
        flexSlots: 1,
        superflex: false,
        kSlots: 0,
        defSlots: 0,
        benchSpots: 5,
        values: { rosterPositions: ["QB", "RB", "WR", "TE", "FLEX", "BN"] },
        source: "sleeper",
      },
      access: {
        role: "owner",
        selectedTeamId,
        selectedTeam: null,
        ownershipVerified: false,
      },
      lastSuccessfulImport: null,
      sync: {
        lastSuccessfulSyncAt: "2025-09-01T00:01:00.000Z",
        lastAttempt: {
          id: `${leagueId}-sync`,
          status: "SUCCESS",
          startedAt: "2025-09-01T00:00:00.000Z",
          completedAt: "2025-09-01T00:01:00.000Z",
          season: "2025",
          week: 4,
          counts: {},
          warnings: [],
          error: null,
        },
        isStale: false,
        staleReason: null,
      },
    },
    teams: [],
    observedWeek: 4,
    standings: { rankSource: "PROVIDER", rows: [] },
    matchups: [],
    rosters: [],
  } as never;
}

function powerQuery(
  response: ReturnType<typeof makePowerRankingsResponse> | undefined,
  overrides: Record<string, unknown> = {},
) {
  return {
    data: response,
    isLoading: false,
    error: null,
    ...overrides,
  };
}

function teamRows() {
  const table = screen.getByRole("table");
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .filter((row) => /Alpha Aces|Beta Bench|Gamma Grinders/.test(row.textContent ?? ""));
}

beforeEach(() => {
  mocks.auth.userId = "user-a";
  mocks.auth.isLoaded = true;
  mocks.routeId = "league-1";
  mocks.routeTab = null;
  mocks.setLocation.mockReset();
  mocks.queryClient.invalidateQueries.mockClear();
  mocks.getPowerRankings.mockReset();
  mocks.getPowerRankings.mockReturnValue(powerQuery(makePowerRankingsResponse()));
  mocks.syncMarketValues.mockReset();
  mocks.syncMarketValues.mockResolvedValue(makeMarketValuesMetadata());
  mocks.syncMarketValuesPending = false;
  mocks.getLeagueOverview.mockReset();
  mocks.getLeagueOverview.mockReturnValue({
    data: makeOverview(),
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });
  mocks.listLeagues.mockReset();
  mocks.listLeagues.mockReturnValue({
    data: {
      leagues: [
        {
          id: "league-1",
          name: "Analytics League",
          provider: "sleeper",
          season: "2025",
        },
      ],
    },
    isLoading: false,
    error: null,
  });
  mocks.selectTeam.mockReset();
  mocks.syncLeague.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Power Rankings ready state", () => {
  it("renders the server's DraftIQu cutoff explanation alongside ready SOS, scores, and ranks", () => {
    const response = makePowerRankingsResponse();
    response.configuration.sosDefinition =
      "Average opponent season Points For over completed persisted matchups. DraftIQu finalizes valid scoring weeks at Tuesday 2:00 AM America/Chicago after the scheduled games, not from a Sleeper completion flag.";
    mocks.getPowerRankings.mockReturnValue(powerQuery(response));

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    expect(screen.getByTestId("sos-methodology").textContent).toBe(response.configuration.sosDefinition);
    expect(screen.getByRole("columnheader", { name: "SOS", exact: true })).toBeTruthy();
    const rows = teamRows();
    expect(rows[0]?.textContent).toContain("420");
    expect(rows[0]?.textContent).toContain("72.3");
    expect(rows[0]?.textContent).toContain("#1");
    expect(screen.queryByTestId("blocked-component-strengthOfSchedule")).toBeNull();
    expect(screen.getByRole("link", { name: "Stats Guy Fantasy" })).toBeTruthy();
  });

  it("renders the API order and exact scores, and marks the selected team", () => {
    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    const rows = teamRows();
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("#1"),
      expect.stringContaining("#2"),
      expect.stringContaining("#3"),
    ]);
    expect(rows[0]?.textContent).toContain("Alpha Aces");
    expect(rows[0]?.textContent).toContain("72.3");
    expect(rows[1]?.textContent).toContain("64.5");
    expect(rows[2]?.textContent).toContain("51.3");
    const teamMarkers = screen.getAllByText("Your Team");
    expect(teamMarkers).toHaveLength(2);
    expect(
      teamMarkers.some((marker) =>
        marker.parentElement?.textContent?.includes("Alpha Aces"),
      ),
    ).toBe(true);
    expect(screen.getAllByText("#1").length).toBeGreaterThanOrEqual(2);
  });

  it("renders READY market-value coverage diagnostics", () => {
    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    expect(screen.getByText("Market Value Coverage")).toBeTruthy();
    expect(screen.getByText("Market-Valued Positions", { exact: true }).parentElement?.textContent).toContain("30");
    expect(screen.getByText(/Explicit zero values are valid/)).toBeTruthy();
    expect(screen.getByText(/K and DEF are excluded from/)).toBeTruthy();
    expect(screen.getByText(/treated as \$0\/non-factor by DraftIQu, not as a provider-reported zero/)).toBeTruthy();
    expect(screen.getByText("Calculation-ready", { exact: true }).parentElement?.textContent).toContain("30");
    expect(screen.getByText("Unavailable / invalid", { exact: true }).parentElement?.textContent).toContain("0");
    expect(screen.getByText("Unresolved", { exact: true }).parentElement?.textContent).toContain("0");
    expect(screen.getByText("Ambiguous", { exact: true }).parentElement?.textContent).toContain("0");
  });

  it("uses the provider value timestamp separately from DraftIQu retrieval and credits Stats Guy", () => {
    const providerValueAsOf = "2024-08-01T00:01:00.000Z";
    const lastSuccessfulRetrieval = "2025-09-02T01:01:00.000Z";
    mocks.getPowerRankings.mockReturnValue(
      powerQuery(
        makePowerRankingsResponse({
          marketValues: makeMarketValuesMetadata({
            providerValueAsOf,
            lastSuccessfulRetrieval,
          }),
        }),
      ),
    );

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    expect(screen.getByText("Market values:").parentElement?.textContent).toContain(
      new Date(providerValueAsOf).toLocaleString(),
    );
    expect(screen.getByText("Market value retrieval:").parentElement?.textContent).toContain(
      new Date(lastSuccessfulRetrieval).toLocaleString(),
    );
    expect(screen.getByRole("link", { name: "Stats Guy Fantasy" }).getAttribute("href")).toBe(
      "https://statsguyfantasy.com",
    );
    expect(
      screen.getByText(/Redraft values may be frozen during the offseason/),
    ).toBeTruthy();
  });

  it("shows an unknown provider value date instead of treating retrieval time as value freshness", () => {
    const requestTimestamp = "2030-01-01T01:01:00.000Z";
    const response = makePowerRankingsResponse({
      marketValues: makeMarketValuesMetadata({
        providerValueAsOf: null,
        retrievedAt: requestTimestamp,
      }),
    });
    mocks.getPowerRankings.mockReturnValue(powerQuery(response));

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    const marketValuesLabel = screen.getByText("Market values:");
    expect(marketValuesLabel.parentElement?.textContent).toContain("Unknown");
    expect(marketValuesLabel.parentElement?.textContent).not.toContain(
      new Date(requestTimestamp).toLocaleString(),
    );
  });

  it("keeps expandable ranking rows keyboard-focusable and exposes aria-expanded", () => {
    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    const toggle = within(screen.getByRole("table")).getAllByRole("button", {
      name: "Toggle details",
    })[0]!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBe("team-details-team-alpha");
    expect((toggle as HTMLButtonElement).tabIndex).toBeGreaterThanOrEqual(0);

    toggle.focus();
    fireEvent.keyDown(toggle, { key: "Enter", code: "Enter", charCode: 13 });
    fireEvent.keyUp(toggle, { key: "Enter", code: "Enter", charCode: 13 });
    // jsdom does not synthesize the browser's native keyboard click; the
    // click below represents that activation while retaining the keyboard
    // focus/semantics assertions above.
    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Power Score Factors")).toBeTruthy();
  });

  it("shows raw values beside normalized component scores and uses API weights", () => {
    const base = makePowerRankingsResponse();
    const response = makePowerRankingsResponse({
      configuration: {
        ...base.configuration,
        weights: {
          startingRosterValue: 0.41,
          record: 0.07,
          pointsFor: 0.18,
          strengthOfSchedule: 0.16,
          pointsAgainst: 0.11,
          benchValue: 0.07,
        },
      },
    });
    mocks.getPowerRankings.mockReturnValue(powerQuery(response));

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);
    fireEvent.click(
      within(screen.getByRole("table")).getAllByRole("button", {
        name: "Toggle details",
      })[0]!,
    );

    const details = screen.getByText("Power Score Factors").parentElement;
    expect(details?.textContent).toContain("Starting Roster Market Value");
    expect(details?.textContent).toContain("100");
    expect(details?.textContent).toContain("80.0");
    expect(details?.textContent).toContain("(41%)");
    expect(screen.getAllByText("Record", { exact: true }).some((node) => node.parentElement?.textContent?.includes("(7%)"))).toBe(true);
    expect(screen.getAllByText("Points For", { exact: true }).some((node) => node.parentElement?.textContent?.includes("(18%)"))).toBe(true);
    expect(screen.getAllByText("Strength of Schedule", { exact: true }).some((node) => node.parentElement?.textContent?.includes("(16%)"))).toBe(true);
    expect(screen.getAllByText("Points Against", { exact: true }).some((node) => node.parentElement?.textContent?.includes("(11%)"))).toBe(true);
    expect(screen.getAllByText("Bench Market Value", { exact: true }).some((node) => node.parentElement?.textContent?.includes("(7%)"))).toBe(true);
  });

  it("displays the server power score without recalculating a weighted score", () => {
    const response = makePowerRankingsResponse({
      rankings: [
        makePowerRankingTeam({
          powerScore: 91.7,
          components: {
            ...makePowerRankingsResponse().rankings[0]!.components,
          },
        }),
      ],
    });
    mocks.getPowerRankings.mockReturnValue(powerQuery(response));

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    expect(screen.getAllByText("91.7")).toHaveLength(2);
    expect(screen.queryByText("72.3")).toBeNull();
  });

  it("builds Why You're Ranked Here from normalized scores, not raw values or a median", () => {
    const selectedTeam = makePowerRankingTeam({
      components: {
        startingRosterValue: makePowerRankingComponent({
          raw: 900,
          normalized: 40,
        }),
        record: makePowerRankingComponent({ raw: 0.5, normalized: 60 }),
        pointsFor: makePowerRankingComponent({ raw: 500, normalized: 70 }),
        strengthOfSchedule: makePowerRankingComponent({ raw: 450, normalized: 65 }),
        pointsAgainst: makePowerRankingComponent({
          raw: 300,
          normalized: 75,
          derivedMetadata: {
            cohortCompleteness: "COMPLETE",
            availableTeamCount: 3,
            cohortTeamCount: 3,
            normalization: "MIN_MAX",
            direction: "LOWER_IS_BETTER",
          },
        }),
        benchValue: makePowerRankingComponent({ raw: 1, normalized: 95 }),
      },
    });
    mocks.getPowerRankings.mockReturnValue(
      powerQuery(makePowerRankingsResponse({ rankings: [selectedTeam] })),
    );

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    const explanation = screen.getByText("Why You're Ranked Here").parentElement;
    expect(explanation?.textContent).toContain("Bench Market Value");
    expect(explanation?.textContent).toContain("95.0");
    expect(explanation?.textContent).toContain("Starting Roster Market Value");
    expect(explanation?.textContent).toContain("40.0");
    expect(explanation?.textContent).not.toContain("900");
    expect(explanation?.textContent).not.toContain("50.0");
  });
});

describe("Power Rankings readiness and freshness", () => {
  it("shows all-team market valuation availability while UNKNOWN SOS withholds final scores", () => {
    const reason = "Matchup completion evidence is UNKNOWN; Strength of Schedule is unavailable.";
    const rankings = Array.from({ length: 14 }, (_, index) => {
      const team = makePowerRankingTeam({
        teamId: `team-${index}`,
        teamName: `Team ${index + 1}`,
        status: "PARTIAL",
        powerScore: null,
        rank: null,
        missingComponents: ["strengthOfSchedule"],
        strengthOfSchedule: null,
        strengthOfScheduleScore: null,
      });
      team.components.strengthOfSchedule = makePowerRankingComponent({
        raw: null, normalized: null, status: "UNAVAILABLE", reasons: [reason],
      });
      return team;
    });
    mocks.getPowerRankings.mockReturnValue(powerQuery(makePowerRankingsResponse({
      status: "PARTIAL",
      reasons: [reason],
      rankings,
      marketValues: makeMarketValuesMetadata({
        coverage: {
          ...makeMarketValuesMetadata().coverage!,
          activeRosterPlayers: 181,
          valuedActiveCanonicalPlayers: 181,
          missingActiveCanonicalPlayers: 0,
          missingCanonicalPlayerIds: [],
        },
      }),
    })));

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    expect(screen.getByTestId("market-calculation-ready").textContent).toContain("all 14 teams");
    expect(screen.getByTestId("market-calculation-ready").textContent).toContain("weights are not redistributed");
    expect(screen.getByTestId("blocked-component-strengthOfSchedule").textContent).toContain("UNKNOWN");
    expect(screen.queryByTestId("blocked-component-startingRosterValue")).toBeNull();
    expect(screen.queryByTestId("blocked-component-benchValue")).toBeNull();
    expect(screen.queryByText(/Unavailable \/ invalid players:/)).toBeNull();
    expect(screen.getByText(/treated as \$0\/non-factor by DraftIQu/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Stats Guy Fantasy" })).toBeTruthy();
    expect(screen.queryByText("72.3")).toBeNull();
    expect(screen.queryByText(/#\d/)).toBeNull();
  });

  it("shows NOT_READY coverage and refresh without fake zero scores or ranks", () => {
    mocks.getPowerRankings.mockReturnValue(
      powerQuery(makeReadinessResponse("NOT_READY")),
    );

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    expect(screen.getByText("Power Rankings Aren't Ready Yet")).toBeTruthy();
    expect(screen.getByText("Stats Guy Fantasy market values haven't been loaded for this league yet.")).toBeTruthy();
    expect(screen.getByText("Refresh Market Values")).toBeTruthy();
    expect(screen.getByText("30")).toBeTruthy();
    expect(screen.getByText("Market-Valued Positions", { exact: true }).parentElement?.textContent).toContain("30");
    expect(screen.getByText("Calculation-ready", { exact: true }).parentElement?.textContent).toContain("0");
    expect(screen.getByText("Unavailable / invalid", { exact: true }).parentElement?.textContent).toContain("6");
    expect(screen.queryByText("#1")).toBeNull();
    expect(screen.queryByText("0.0")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("surfaces response-derived blocked components and the SOS completion blocker", () => {
    const base = makeReadinessResponse("NOT_READY");
    const sosReason = "No completed, unambiguous two-participant matchup is available";
    const diagnosticRows = Array.from({ length: 14 }, (_, index) => {
      const template = base.rankings[0]!;
      return {
        ...template,
        teamId: `diagnostic-team-${index + 1}`,
        teamName: `Synthetic Team ${index + 1}`,
        rank: null,
        powerScore: null,
        status: "NOT_READY" as const,
        missingComponents: [
          "startingRosterValue",
          "strengthOfSchedule",
          "benchValue",
        ],
        startingRosterValue: null,
        startingRosterValueScore: null,
        benchValue: null,
        benchValueScore: null,
        recordScore: null,
        pointsForScore: null,
        pointsAgainstScore: null,
        strengthOfSchedule: null,
        strengthOfScheduleScore: null,
        components: {
          ...template.components,
          startingRosterValue: makePowerRankingComponent({
            raw: null,
            normalized: null,
            status: "UNAVAILABLE",
            reasons: [
              'Missing market value for potential starter or bench player "sleeper_player_123abc".',
              'Missing market value for potential starter or bench player "sleeper_player_456def".',
            ],
          }),
          strengthOfSchedule: makePowerRankingComponent({
            raw: null,
            normalized: null,
            status: "UNAVAILABLE",
            reasons: [sosReason, sosReason],
          }),
          benchValue: makePowerRankingComponent({
            raw: null,
            normalized: null,
            status: "UNAVAILABLE",
            reasons: ["Market value is unavailable."],
          }),
        },
        optimizer: null,
      };
    });
    mocks.getPowerRankings.mockReturnValue(
      powerQuery(
        makeReadinessResponse("NOT_READY", {
          rankings: diagnosticRows,
        }),
      ),
    );

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    const blockedComponents = screen.getByTestId("power-rankings-blocked-components");
    expect(blockedComponents).toBeTruthy();
    expect(
      screen.getByTestId("blocked-component-strengthOfSchedule").textContent,
    ).toContain("Strength of Schedule");
    expect(
      screen.getByTestId("blocked-component-strengthOfSchedule").textContent,
    ).toContain("14 teams affected");
    expect(
      screen.getByTestId("blocked-component-strengthOfSchedule").textContent,
    ).toContain(sosReason);
    expect(
      screen
        .getByTestId("blocked-component-strengthOfSchedule")
        .textContent?.split(sosReason).length,
    ).toBe(2);
    expect(screen.getByTestId("blocked-component-startingRosterValue").textContent).toContain(
      "14 teams affected",
    );
    expect(screen.getByTestId("blocked-component-startingRosterValue").textContent).toContain(
      "Market values are missing for active roster players.",
    );
    expect(blockedComponents.textContent).not.toContain("sleeper_player_");
    expect(screen.getByTestId("blocked-component-benchValue").textContent).toContain(
      "14 teams affected",
    );
    expect(screen.queryByText("72.3")).toBeNull();
    expect(screen.queryByText(/#\d/)).toBeNull();
  });

  it("labels PARTIAL diagnostics while hiding non-null rank and score payloads", () => {
    const base = makeReadinessResponse("PARTIAL");
    const response = {
      ...base,
      rankings: base.rankings.map((team, index) => ({
        ...team,
        // Diagnostic payloads can contain rank/score values even though the
        // incomplete response must not present them as authoritative.
        rank: index + 1,
        powerScore: [72.3, 64.5, 51.3][index]!,
        startingRosterValue: 100 - index * 10,
        benchValue: 40 - index * 5,
      })),
      marketValues: makeMarketValuesMetadata({
        status: "STALE",
        isStale: true,
        coverage: {
          ...base.marketValues.coverage,
          valuedActiveCanonicalPlayers: 24,
          missingActiveCanonicalPlayers: 2,
          unresolvedActivePlayers: 3,
          ambiguousActivePlayers: 1,
          unresolvedActiveProviderPlayerIds: [
            "provider-unresolved-1",
            "provider-unresolved-2",
            "provider-unresolved-3",
          ],
          ambiguousActiveProviderPlayerIds: ["provider-ambiguous-1"],
        },
      }),
    };
    mocks.getPowerRankings.mockReturnValue(powerQuery(response));
    expect(response.rankings[0]?.rank).toBe(1);
    expect(response.rankings[0]?.powerScore).toBe(72.3);

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    expect(screen.getByText("Partial Data")).toBeTruthy();
    expect(screen.getByText(/market values are missing for some roster players/i)).toBeTruthy();
    const rows = teamRows();
    expect(rows.every((row) => row.textContent?.includes("—"))).toBe(true);
    expect(rows.every((row) => !/#\d/.test(row.textContent ?? ""))).toBe(true);
    expect(screen.queryByText("72.3")).toBeNull();
    expect(screen.getByText("Unresolved", { exact: true }).parentElement?.textContent).toContain("3");
    expect(screen.getByText("Ambiguous", { exact: true }).parentElement?.textContent).toContain("1");
    expect(screen.getByText("Unavailable / invalid", { exact: true }).parentElement?.textContent).toContain("2");
    expect(screen.queryByText("#1")).toBeNull();
    expect(screen.queryByText("0.0")).toBeNull();
  });

  it("keeps stale READY rankings visible with separate league/market timestamps and failure diagnostics", () => {
    const response = makePowerRankingsResponse({
      freshness: {
        lastSuccessfulSyncAt: "2025-09-01T00:01:00.000Z",
        isStale: true,
        staleReason: "Latest league synchronization failed",
        latestFailedAttempt: {
          id: "league-failed",
          status: "FAILED",
          startedAt: "2025-09-02T00:00:00.000Z",
          completedAt: "2025-09-02T00:01:00.000Z",
          season: "2025",
          week: 5,
          counts: {},
          warnings: [],
          error: "Sleeper refresh failed",
        },
      },
      marketValues: makeMarketValuesMetadata({
        isStale: true,
        status: "STALE",
        providerValueAsOf: "2024-08-01T00:01:00.000Z",
        lastSuccessfulRetrieval: "2025-09-02T01:01:00.000Z",
        latestAttempt: makeMarketValueAttempt({
          id: "market-failed",
          status: "FAILED",
          error: "Stats Guy refresh failed",
          retryAfterSeconds: null,
        }),
        latestFailure: makeMarketValueAttempt({
          id: "market-failed",
          status: "FAILED",
          error: "Stats Guy refresh failed",
          retryAfterSeconds: null,
        }),
      }),
    });
    mocks.getPowerRankings.mockReturnValue(powerQuery(response));

    const staleOverview = makeOverview() as any;
    staleOverview.league.sync = {
      ...staleOverview.league.sync,
      isStale: true,
      staleReason: "Latest league synchronization failed",
      lastAttempt: {
        ...staleOverview.league.sync.lastAttempt,
        id: "league-failed",
        status: "FAILED",
        startedAt: "2025-09-02T00:00:00.000Z",
        completedAt: "2025-09-02T00:01:00.000Z",
        week: 5,
        error: "Sleeper refresh failed",
      },
    };

    render(<LeaguePowerRankingsTab overview={staleOverview} />);

    expect(screen.getByText(/STALE DATA/)).toBeTruthy();
    expect(screen.getByText(/Latest market value refresh failed: Stats Guy refresh failed/)).toBeTruthy();
    expect(screen.getAllByText("Alpha Aces").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("League data:").parentElement?.textContent).toMatch(/2025/);
    expect(screen.getByText("Market values:").parentElement?.textContent).toMatch(/2024/);
    expect(screen.getByText(/Latest league sync failed: Sleeper refresh failed/)).toBeTruthy();
    expect(screen.getByText(/Stats Guy refresh failed/)).toBeTruthy();
  });

  it("does not label a historical market failure as the latest after a successful attempt", () => {
    const historicalFailure = makeMarketValueAttempt({
      id: "market-failed-old",
      status: "FAILED",
      startedAt: "2025-08-01T01:00:00.000Z",
      error: "Old Stats Guy failure",
      retryAfterSeconds: null,
    });
    const response = makePowerRankingsResponse({
      freshness: {
        ...makePowerRankingsResponse().freshness,
        isStale: true,
        staleReason: "Calculation is stale",
      },
      marketValues: makeMarketValuesMetadata({
        status: "STALE",
        isStale: true,
        latestAttempt: makeMarketValueAttempt({
          id: "market-success-new",
          status: "SUCCESS",
          startedAt: "2025-09-02T01:00:00.000Z",
          error: null,
          retryAfterSeconds: null,
        }),
        latestFailure: historicalFailure,
      }),
    });
    mocks.getPowerRankings.mockReturnValue(powerQuery(response));

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    expect(screen.queryByText(/Latest market value refresh failed/)).toBeNull();
    expect(screen.getByText(/Past market value refresh failed: Old Stats Guy failure/)).toBeTruthy();
  });

  it("distinguishes league-only staleness from current market values", () => {
    const overview = makeOverview() as any;
    overview.league.sync = {
      ...overview.league.sync,
      isStale: true,
      staleReason: "League refresh is stale",
    };
    const response = makePowerRankingsResponse({
      freshness: {
        ...makePowerRankingsResponse().freshness,
        isStale: true,
        staleReason: "League refresh is stale",
      },
      marketValues: makeMarketValuesMetadata({ isStale: false, status: "AVAILABLE" }),
    });
    mocks.getPowerRankings.mockReturnValue(powerQuery(response));

    render(<LeaguePowerRankingsTab overview={overview} />);

    expect(screen.getByText(/STALE DATA/)).toBeTruthy();
    expect(screen.getByText("League sync:").parentElement?.textContent).toContain("(Stale)");
    expect(screen.getByText("League data:").parentElement?.textContent).not.toContain("(Stale)");
    expect(screen.getByText("Market values:").parentElement?.textContent).not.toContain("(Stale)");
  });

  it("distinguishes stale market values while league data remains current", () => {
    const response = makePowerRankingsResponse({
      freshness: {
        ...makePowerRankingsResponse().freshness,
        isStale: true,
        staleReason: "Market values are stale",
      },
      marketValues: makeMarketValuesMetadata({ isStale: true, status: "STALE" }),
    });
    mocks.getPowerRankings.mockReturnValue(powerQuery(response));

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    expect(screen.getByText(/STALE DATA/)).toBeTruthy();
    expect(screen.getByText("League data:").parentElement?.textContent).not.toContain("(Stale)");
    expect(screen.getByText("Market values:").parentElement?.textContent).toContain("(Stale)");
  });

  it("does not poll rankings and keeps the request account-scoped", () => {
    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    const call = mocks.getPowerRankings.mock.calls[0];
    expect(call?.[0]).toBe("league-1");
    expect(call?.[1]?.query?.enabled).toBe(true);
    expect(call?.[1]?.query?.queryKey).toEqual([
      "clerk-user",
      "user-a",
      "/api/leagues/league-1/power-rankings",
    ]);
    expect(call?.[1]?.query?.refetchInterval).toBeUndefined();
  });
});

describe("Power Rankings refresh behavior", () => {
  it.each([
    ["FAILED", "Provider returned no usable market values"],
    ["PARTIAL", "Some player market values remain unresolved"],
  ] as const)(
    "sends an empty server-derived refresh payload for HTTP 200 %s and renders its diagnostics",
    async (status, errorMessage) => {
      const failedAttempt = makeMarketValueAttempt({
        status,
        error: errorMessage,
        recordsAccepted: status === "FAILED" ? 0 : 2,
        retryAfterSeconds: null,
      });
      const returnedMetadata = makeMarketValuesMetadata({
        status: status === "FAILED" ? "UNAVAILABLE" : "STALE",
        latestAttempt: failedAttempt,
        latestFailure: failedAttempt,
      });
      mocks.syncMarketValues.mockResolvedValue(returnedMetadata);

      const initial = makePowerRankingsResponse();
      const updated = makePowerRankingsResponse({
        marketValues: returnedMetadata,
        freshness: {
          ...initial.freshness,
          isStale: true,
          latestFailedAttempt: null,
        },
      });
      mocks.getPowerRankings.mockReturnValue(powerQuery(initial));
      const view = render(<LeaguePowerRankingsTab overview={makeOverview()} />);

      fireEvent.click(screen.getByRole("button", { name: "Refresh Market Values" }));
      await waitFor(() =>
        expect(mocks.syncMarketValues).toHaveBeenCalledWith({
          leagueId: "league-1",
          data: {},
        }),
      );
      expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: [
          "clerk-user",
          "user-a",
          "/api/leagues/league-1/power-rankings",
        ],
        exact: true,
      });
      expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: [
          "clerk-user",
          "user-a",
          "/api/leagues/league-1/market-values",
        ],
        exact: true,
      });

      mocks.getPowerRankings.mockReturnValue(powerQuery(updated));
      view.rerender(<LeaguePowerRankingsTab overview={makeOverview()} />);
      expect(screen.getByRole("alert").textContent).toContain(errorMessage);
    },
  );

  it("honors a server-provided 7200-second retry interval", async () => {
    const startedAt = new Date(Date.now() - 1_000).toISOString();
    const retryAttempt = makeMarketValueAttempt({
      id: "market-retry-7200",
      status: "FAILED",
      startedAt,
      error: "Provider rate limit",
      retryAfterSeconds: 7200,
    });
    mocks.syncMarketValues.mockResolvedValue(
      makeMarketValuesMetadata({
        status: "STALE",
        isStale: true,
        latestAttempt: retryAttempt,
        latestFailure: retryAttempt,
      }),
    );
    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    fireEvent.click(screen.getByRole("button", { name: "Refresh Market Values" }));
    await waitFor(() => expect(mocks.syncMarketValues).toHaveBeenCalledTimes(1));

    const button = await screen.findByRole("button", { name: /Refresh in 120m/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("honors the server-provided one-day cooldown after a successful refresh", async () => {
    const successfulAttempt = makeMarketValueAttempt({
      id: "market-success-86400",
      status: "SUCCESS",
      startedAt: new Date(Date.now() - 1_000).toISOString(),
      retryAfterSeconds: 86400,
    });
    mocks.syncMarketValues.mockResolvedValue(
      makeMarketValuesMetadata({
        latestAttempt: successfulAttempt,
        latestFailure: null,
      }),
    );
    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    fireEvent.click(screen.getByRole("button", { name: "Refresh Market Values" }));

    const button = await screen.findByRole("button", { name: /Refresh in 1440m/ });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not overwrite calculation metadata with the refresh response before GET updates it", async () => {
    const initial = makePowerRankingsResponse();
    const refreshedMetadata = makeMarketValuesMetadata({
      providerValueAsOf: "2026-01-01T00:01:00.000Z",
      lastSuccessfulRetrieval: "2026-01-01T01:01:00.000Z",
      retrievedAt: "2026-01-01T01:01:00.000Z",
      lastObservedAt: "2026-01-01T01:01:00.000Z",
      snapshotId: "market-snapshot-new",
    });
    const updated = makePowerRankingsResponse({ marketValues: refreshedMetadata });
    mocks.getPowerRankings.mockReturnValue(powerQuery(initial));
    mocks.syncMarketValues.mockResolvedValue(refreshedMetadata);
    const view = render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    fireEvent.click(screen.getByRole("button", { name: "Refresh Market Values" }));
    await waitFor(() => expect(mocks.syncMarketValues).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Market values:").parentElement?.textContent).not.toContain("2026");

    mocks.getPowerRankings.mockReturnValue(powerQuery(updated));
    view.rerender(<LeaguePowerRankingsTab overview={makeOverview()} />);
    expect(screen.getByText("Market values:").parentElement?.textContent).toContain("2026");
  });

  it("disables refresh during the provider cooldown after HTTP 429", async () => {
    mocks.syncMarketValues.mockRejectedValue({
      status: 429,
      data: {
        error: "Market values are on cooldown",
        details: { retryAfterSeconds: 3600 },
      },
    });
    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    fireEvent.click(screen.getByRole("button", { name: "Refresh Market Values" }));
    const button = await screen.findByRole("button", { name: /Refresh in 60m/ });
    expect(button).toBeTruthy();
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Sync Error: Market values are on cooldown/)).toBeTruthy();
  });

  it("does not consume a provider cooldown for an unsupported-context diagnostic", async () => {
    const diagnosticAttempt = makeMarketValueAttempt({
      id: "unsupported-context",
      status: "FAILED",
      startedAt: new Date(Date.now() - 1_000).toISOString(),
      error: "TE premium is not supported by Stats Guy",
      retryAfterSeconds: 7200,
    });
    const unsupported = makeMarketValuesMetadata({
      status: "UNSUPPORTED",
      context: null,
      latestAttempt: diagnosticAttempt,
      latestFailure: diagnosticAttempt,
    });
    mocks.getPowerRankings.mockReturnValue(
      powerQuery(makePowerRankingsResponse({ marketValues: unsupported })),
    );

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    const button = screen.getByRole("button", { name: "Refresh Market Values" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() =>
      expect(mocks.syncMarketValues).toHaveBeenCalledWith({
        leagueId: "league-1",
        data: {},
      }),
    );
  });

  it("re-enables refresh after a transport failure and completed read invalidation", async () => {
    mocks.syncMarketValues
      .mockRejectedValueOnce(new Error("Network unavailable"))
      .mockResolvedValueOnce(makeMarketValuesMetadata());
    render(<LeaguePowerRankingsTab overview={makeOverview()} />);
    const button = screen.getByRole("button", {
      name: "Refresh Market Values",
    }) as HTMLButtonElement;

    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.getByText(/Network unavailable/)).toBeTruthy();
      expect(button.disabled).toBe(false);
    });
    fireEvent.click(button);
    await waitFor(() => expect(mocks.syncMarketValues).toHaveBeenCalledTimes(2));
  });

  it("does not apply a late refresh result after an account switch", async () => {
    let resolveRefresh: (value: unknown) => void = () => {};
    mocks.syncMarketValues.mockReturnValue(
      new Promise((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    const view = render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    fireEvent.click(screen.getByRole("button", { name: "Refresh Market Values" }));
    await waitFor(() => expect(mocks.syncMarketValues).toHaveBeenCalledTimes(1));

    mocks.auth.userId = "user-b";
    view.rerender(<LeaguePowerRankingsTab overview={makeOverview()} />);
    mocks.queryClient.invalidateQueries.mockClear();
    resolveRefresh(makeMarketValuesMetadata());

    await waitFor(() => expect(mocks.syncMarketValues).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.queryClient.invalidateQueries).not.toHaveBeenCalled();
    expect(screen.queryByText(/Sync Error/)).toBeNull();
  });

  it("does not invalidate queries when a refresh promise settles after unmount", async () => {
    let resolveRefresh: (value: unknown) => void = () => {};
    mocks.syncMarketValues.mockReturnValue(
      new Promise((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    const view = render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    fireEvent.click(screen.getByRole("button", { name: "Refresh Market Values" }));
    await waitFor(() => expect(mocks.syncMarketValues).toHaveBeenCalledTimes(1));

    view.unmount();
    mocks.queryClient.invalidateQueries.mockClear();
    resolveRefresh(makeMarketValuesMetadata());
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.queryClient.invalidateQueries).not.toHaveBeenCalled();
  });
});

describe("Power Rankings loading, errors, mobile, and navigation", () => {
  it("does not flash rankings while loading and exposes a retry action on errors", () => {
    mocks.getPowerRankings.mockReturnValue(
      powerQuery(undefined, { isLoading: true }),
    );
    const view = render(<LeaguePowerRankingsTab overview={makeOverview()} />);
    expect(screen.queryByText("Alpha Aces")).toBeNull();
    expect(screen.queryByText("72.3")).toBeNull();

    const refetch = vi.fn();
    mocks.getPowerRankings.mockReturnValue(
      powerQuery(undefined, {
        isLoading: false,
        error: { data: { error: "Power Rankings are temporarily unavailable" } },
        refetch,
      }),
    );
    view.rerender(<LeaguePowerRankingsTab overview={makeOverview()} />);
    expect(screen.getByText("Failed to load Power Rankings")).toBeTruthy();
    expect(screen.getByText("Power Rankings are temporarily unavailable")).toBeTruthy();
    const retry = screen.getByRole("button", { name: /try again|retry/i });
    expect(retry).toBeTruthy();
    fireEvent.click(retry);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps valid cached ranks visible with a retry when the GET refresh fails", () => {
    const refetch = vi.fn();
    mocks.getPowerRankings.mockReturnValue(
      powerQuery(makePowerRankingsResponse(), {
        error: {
          status: 503,
          data: { error: "Power Rankings read temporarily unavailable" },
        },
        refetch,
      }),
    );

    render(<LeaguePowerRankingsTab overview={makeOverview()} />);

    expect(teamRows()[0]?.textContent).toContain("#1");
    expect(teamRows()[0]?.textContent).toContain("72.3");
    expect(screen.getByRole("alert").textContent).toMatch(/cached calculation data/i);
    expect(screen.getByRole("alert").textContent).toMatch(/Retry/);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("guards private data until auth loads and changes account-scoped query keys", () => {
    mocks.auth.isLoaded = false;
    mocks.getPowerRankings.mockReturnValue(powerQuery(undefined));
    const view = render(<LeaguePowerRankingsTab overview={makeOverview()} />);
    expect(mocks.getPowerRankings.mock.calls[0]?.[1]?.query?.enabled).toBe(false);

    mocks.auth.isLoaded = true;
    mocks.auth.userId = "user-b";
    mocks.getPowerRankings.mockReturnValue(powerQuery(makePowerRankingsResponse()));
    view.rerender(<LeaguePowerRankingsTab overview={makeOverview()} />);
    const latestCall = mocks.getPowerRankings.mock.calls.at(-1);
    expect(latestCall?.[1]?.query?.queryKey).toEqual([
      "clerk-user",
      "user-b",
      "/api/leagues/league-1/power-rankings",
    ]);
  });

  it("keeps an unauthorized Power Rankings route behind the existing auth boundary", () => {
    mocks.auth.userId = null;

    render(
      <LeagueAuthBoundary>
        <LeaguePowerRankingsTab overview={makeOverview()} />
      </LeagueAuthBoundary>,
    );

    expect(screen.getByRole("heading", { name: "Sign in to My Leagues" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in to continue" })).toBeTruthy();
    expect(screen.queryByText("Power Rankings")).toBeNull();
    expect(mocks.getPowerRankings).not.toHaveBeenCalled();
  });

  it("keeps critical ranking information rendered at a mobile viewport", () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 390,
    });
    try {
      render(<LeaguePowerRankingsTab overview={makeOverview()} />);
      expect(screen.getByText("Power Rankings")).toBeTruthy();
      expect(screen.getAllByText("Alpha Aces").length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText("72.3").length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText("Your Team").length).toBeGreaterThanOrEqual(2);
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalWidth,
      });
    }
  });

  it("navigates to the specific Power Rankings path while retaining Coming Soon routes", () => {
    render(<LeagueDetail />);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Power Rankings" }));
    expect(mocks.setLocation).toHaveBeenCalledWith(
      "/leagues/league-1/power-rankings",
    );
    expect(
      screen.getByRole("tab", { name: /Trades Coming Soon/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole("tab", { name: /Waivers Coming Soon/ }),
    ).toBeTruthy();
    expect(
      (screen.getByRole("tab", { name: /Trades Coming Soon/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
