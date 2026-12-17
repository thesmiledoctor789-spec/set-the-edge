import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

class IntersectionObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
import type { LeagueListItem, LeagueOverview, PowerRankingsResponse } from "@workspace/api-client-react";
import { cloneIronThroneOverview } from "./phase10a-real-fixtures";
import { makeIronThronePowerRankingsResponse } from "./iron-throne-power-rankings-fixture";

const mocks = vi.hoisted(() => ({
  auth: { isLoaded: true, userId: "home-user" as string | null },
  search: "",
  list: vi.fn(),
  overview: vi.fn(),
  power: vi.fn(),
  refetchList: vi.fn(),
  refetchOverview: vi.fn(),
  refetchPower: vi.fn(),
  listResult: {} as Record<string, unknown>,
  overviewResult: {} as Record<string, unknown>,
  powerResult: {} as Record<string, unknown>,
}));

vi.mock("@clerk/react", () => ({ useAuth: () => mocks.auth }));
vi.mock("@workspace/access", () => ({
  founderWindowOpen: () => false,
  ShareDraftIQu: () => <div data-testid="share-draftiqu" />,
  UpgradePrompt: () => <div data-testid="upgrade-prompt" />,
  PremiumBadge: () => <div data-testid="premium-badge" />,
  useEntitlements: () => ({ entitlements: { isFounder: false, isPremium: false }, isLoading: false }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    <a href={href} {...props}>{children}</a>,
  useSearch: () => mocks.search,
}));
vi.mock("@workspace/api-client-react", () => ({
  getListLeaguesQueryKey: () => ["/api/leagues"],
  getGetLeagueOverviewQueryKey: (id: string) => [`/api/leagues/${id}/overview`],
  getGetPowerRankingsQueryKey: (id: string) => [`/api/leagues/${id}/power-rankings`],
  useListLeagues: (...args: unknown[]) => {
    mocks.list(...args);
    return mocks.listResult;
  },
  useGetLeagueOverview: (...args: unknown[]) => {
    mocks.overview(...args);
    return mocks.overviewResult;
  },
  useGetPowerRankings: (...args: unknown[]) => {
    mocks.power(...args);
    return mocks.powerResult;
  },
}));

import { Dashboard } from "@/components/home/Dashboard";
import { Home } from "@/pages/Home";

const getExplicitLeagueId = () => {
  return mocks.search ? new URLSearchParams(mocks.search).get("league") : null;
};

const leagueId = "league-iron-throne";
const selectedTeamId = "team-chumps";
const opponentTeamId = "team-opponent";

function makeLeague(overrides: Partial<LeagueListItem> = {}): LeagueListItem {
  return {
    id: leagueId,
    name: "The Iron Throne",
    provider: "sleeper",
    providerLeagueId: "provider-league",
    season: "2026",
    teamCount: 14,
    scoringFormat: "Full PPR",
    pprValue: 1,
    selectedTeam: {
      id: selectedTeamId,
      teamKey: "sleeper-roster:1",
      name: "TDs Are For Chumps",
      managerName: null,
      source: "sleeper",
      isSelected: true,
      ownershipVerified: true,
    },
    syncStatus: "SYNCED",
    lastSuccessfulImport: "2026-09-17T13:37:37.420Z",
    sync: {
      lastSuccessfulSyncAt: "2026-09-17T13:37:37.420Z",
      lastAttempt: null,
      isStale: false,
      staleReason: null,
    },
    ...overrides,
  };
}

function dashboardOverview(): LeagueOverview {
  const overview = cloneIronThroneOverview() as any;
  overview.league.id = leagueId;
  overview.league.name = "The Iron Throne";
  overview.league.access.selectedTeamId = selectedTeamId;
  overview.teams = [
    {
      ...overview.teams[0],
      id: selectedTeamId,
      name: "TDs Are For Chumps",
      isSelected: true,
    },
    {
      ...overview.teams[1],
      id: opponentTeamId,
      name: "Average Fantasy Team",
      isSelected: false,
    },
  ];
  overview.standings = {
    rankSource: "PROVIDER",
    rows: [{ teamId: selectedTeamId, wins: 0, losses: 1, ties: 0 }],
  };
  overview.observedWeek = 2;
  overview.matchups = [{
    id: "matchup-current",
    season: 2026,
    week: 2,
    matchupId: "1",
    completionState: "UNKNOWN",
    rawCompletionState: "UNKNOWN",
    effectiveFinalization: {
      completionState: "UNKNOWN",
      cutoffPassed: false,
      sameSeason: true,
      structurallyValid: true,
      invalidatesSos: true,
      invalidReason: null,
    },
    participants: [
      { teamId: selectedTeamId, teamName: "TDs Are For Chumps", score: 0, points: 0, result: "UNDECIDED", lineup: [] },
      { teamId: opponentTeamId, teamName: "Average Fantasy Team", score: 0, points: 0, result: "UNDECIDED", lineup: [] },
    ],
  }, {
    id: "matchup-recent-policy-final",
    season: 2026,
    week: 1,
    matchupId: "2",
    completionState: "UNKNOWN",
    rawCompletionState: "UNKNOWN",
    effectiveFinalization: {
      completionState: "COMPLETE",
      cutoffPassed: true,
      sameSeason: true,
      structurallyValid: true,
      invalidatesSos: false,
      invalidReason: null,
    },
    participants: [
      { teamId: selectedTeamId, teamName: "TDs Are For Chumps", score: 110, points: 110, result: "WIN", lineup: [] },
      { teamId: opponentTeamId, teamName: "Average Fantasy Team", score: 100, points: 100, result: "LOSS", lineup: [] },
    ],
  }];
  overview.tradeHistory = { availability: "AVAILABLE", trades: [] };
  overview.waiverHistory = { availability: "AVAILABLE", transactions: [] };
  return overview;
}

function dashboardPower(overrides: Record<string, unknown> = {}): PowerRankingsResponse {
  const power = makeIronThronePowerRankingsResponse() as any;
  power.status = "READY";
  power.rankings = [{
    ...power.rankings[0],
    teamId: selectedTeamId,
    teamName: "TDs Are For Chumps",
    rank: 4,
    powerScore: 0,
    status: "READY",
    ...overrides,
  }];
  return power;
}

function showList(leagues: LeagueListItem[] = [makeLeague()], extra: Record<string, unknown> = {}) {
  mocks.listResult = {
    data: { leagues },
    isLoading: false,
    error: null,
    isFetching: false,
    refetch: mocks.refetchList,
    ...extra,
  };
}

function selectLeague() {
  mocks.search = `?league=${leagueId}`;
}

beforeEach(() => {
  mocks.auth.isLoaded = true;
  mocks.auth.userId = "home-user";
  mocks.search = "";
  mocks.list.mockReset();
  mocks.overview.mockReset();
  mocks.power.mockReset();
  mocks.refetchList.mockReset();
  mocks.refetchOverview.mockReset();
  mocks.refetchPower.mockReset();
  showList();
  mocks.overviewResult = {
    data: dashboardOverview(), isLoading: false, error: null, isFetching: false,
    refetch: mocks.refetchOverview,
  };
  mocks.powerResult = {
    data: dashboardPower(), isLoading: false, error: null, isFetching: false,
    refetch: mocks.refetchPower,
  };
});

afterEach(cleanup);

describe("personalized Home dashboard", () => {
  it("preserves the original public Home and makes no private hook requests", () => {
    mocks.auth.userId = null;
    render(<Home />);

    expect(screen.getByRole("heading", { name: /The ultimate edge for your entire season/i })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Best Ball/i }).getAttribute("href")).toBe("/best-ball/");
    expect(screen.getByRole("link", { name: /Redraft/i }).getAttribute("href")).toBe("/redraft/");
    expect(screen.getByRole("link", { name: /Season Record Predictor/i }).getAttribute("href")).toBe("/record-predictor/");
    expect(screen.queryByRole("link", { name: /Vegas Value/i })).toBeNull();
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.overview).not.toHaveBeenCalled();
    expect(mocks.power).not.toHaveBeenCalled();
    expect(screen.queryByText("The Iron Throne")).toBeNull();
  });

  it("shows the signed-in library but never silently selects the first league", () => {
    const storage = vi.spyOn(Storage.prototype, "setItem");
    render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    expect(screen.getByRole("heading", { name: "My Leagues" })).toBeTruthy();
    expect(screen.getByRole("article", { name: "The Iron Throne" })).toBeTruthy();
    expect(screen.getByText("TDs Are For Chumps")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "No league selected" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Open League Hub/i })).toBeNull();
    expect(mocks.overview).toHaveBeenCalledTimes(1);
    expect(mocks.power).toHaveBeenCalledTimes(1);
    expect((mocks.overview.mock.calls[0][1] as any).query.enabled).toBe(false);
    expect((mocks.power.mock.calls[0][1] as any).query.enabled).toBe(false);
    expect(storage).not.toHaveBeenCalled();
    storage.mockRestore();
  });

  it("authorizes an explicit URL selection through the list and uses one user-scoped query per dataset", () => {
    selectLeague();
    render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    expect(screen.getAllByText("The Iron Throne").length).toBeGreaterThan(0);
    expect(screen.getAllByText("TDs Are For Chumps").length).toBeGreaterThan(0);
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(mocks.overview).toHaveBeenCalledTimes(1);
    expect(mocks.power).toHaveBeenCalledTimes(1);
    expect((mocks.list.mock.calls[0][0] as any).query).toMatchObject({
      enabled: true,
      queryKey: ["clerk-user", "home-user", "/api/leagues"],
    });
    expect(mocks.overview.mock.calls[0]).toEqual([
      leagueId,
      { query: expect.objectContaining({
        enabled: true,
        queryKey: ["clerk-user", "home-user", `/api/leagues/${leagueId}/overview`],
      }) },
    ]);
    expect(mocks.power.mock.calls[0]).toEqual([
      leagueId,
      { query: expect.objectContaining({
        enabled: true,
        queryKey: ["clerk-user", "home-user", `/api/leagues/${leagueId}/power-rankings`],
      }) },
    ]);
  });

  it("renders READY ranking values including a real zero, and all Hub quick links", () => {
    selectLeague();
    render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    const powerHeading = screen.getByRole("heading", { name: "Power Ranking" });
    const powerCard = powerHeading.closest("article") ?? powerHeading.parentElement?.parentElement;
    expect(powerCard).toBeTruthy();
    expect(within(powerCard as HTMLElement).getByText("#4")).toBeTruthy();
    expect(within(powerCard as HTMLElement).getByText("0.00")).toBeTruthy();
    expect(within(powerCard as HTMLElement).getByText("0-1-0")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Current Matchup" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Recent Activity" })).toBeTruthy();

    const expectedLinks = [
      ["Open League Hub", `/leagues/${leagueId}`],
      ["Overview", `/leagues/${leagueId}`],
      ["Rosters", `/leagues/${leagueId}/rosters`],
      ["Power Rankings", `/leagues/${leagueId}/power-rankings`],
      ["Matchups", `/leagues/${leagueId}/matchups`],
      ["Trades", `/leagues/${leagueId}/trades`],
      ["Waivers", `/leagues/${leagueId}/waivers`],
    ];
    for (const [name, href] of expectedLinks) {
      expect(screen.getAllByRole("link", { name: new RegExp(`^${name}`) })
        .some(link => link.getAttribute("href") === href)).toBe(true);
    }
  });

  it("does not display a rank or score unless the rankings response and selected row are READY", () => {
    selectLeague();
    mocks.powerResult = {
      data: dashboardPower({ rank: 0, powerScore: 0, status: "NOT_READY" }),
      isLoading: false,
      error: null,
    };
    render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    expect(screen.getByText(/Ranking unavailable/i)).toBeTruthy();
    expect(screen.queryByText("#0")).toBeNull();
  });

  it("distinguishes an unfinalized 0-0 matchup from unavailable scores", () => {
    selectLeague();
    render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    const matchupHeading = screen.getByRole("heading", { name: "Current Matchup" });
    const matchupCard = matchupHeading.closest("article") ?? matchupHeading.parentElement?.parentElement;
    expect(matchupCard).toBeTruthy();
    expect(within(matchupCard as HTMLElement).getByText(/Week 2/).textContent).toMatch(/result pending/i);
    expect(within(matchupCard as HTMLElement).getAllByText("0.00")).toHaveLength(2);
    expect(within(matchupCard as HTMLElement).queryByText(/^W$/)).toBeNull();
    expect(within(matchupCard as HTMLElement).queryByText(/^L$/)).toBeNull();
    expect(screen.getByText(/Recent (result|finalized)/i).parentElement?.textContent).toMatch(/Week 1.*W/i);
  });

  it("renders a persisted zero score differently from a missing matchup score", () => {
    selectLeague();
    const overview = dashboardOverview() as any;
    overview.matchups[0].participants[1].score = null;
    overview.matchups[0].participants[1].points = null;
    mocks.overviewResult = {
      data: overview, isLoading: false, error: null, isFetching: false,
      refetch: mocks.refetchOverview,
    };
    render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    const matchupHeading = screen.getByRole("heading", { name: "Current Matchup" });
    const matchupCard = matchupHeading.closest("article") ?? matchupHeading.parentElement?.parentElement;
    expect(within(matchupCard as HTMLElement).getByText("0.00")).toBeTruthy();
    expect(within(matchupCard as HTMLElement).getByText("-")).toBeTruthy();
  });

  it("labels policy-finalized raw UNKNOWN matchups as final and shows the persisted result", () => {
    selectLeague();
    const overview = dashboardOverview() as any;
    overview.matchups[0] = {
      ...overview.matchups[0],
      completionState: "UNKNOWN",
      rawCompletionState: "UNKNOWN",
      effectiveFinalization: {
        completionState: "COMPLETE",
        cutoffPassed: true,
        sameSeason: true,
        structurallyValid: true,
        invalidatesSos: false,
        invalidReason: null,
      },
      participants: [
        { ...overview.matchups[0].participants[0], score: 75.2, result: "LOSS" },
        { ...overview.matchups[0].participants[1], score: 138.26, result: "WIN" },
      ],
    };
    mocks.overviewResult = { data: overview, isLoading: false, error: null };
    render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    expect(screen.getByText(/Week 2/).textContent).toMatch(/finalized by Set the Edge/i);
    expect(screen.getByText(/^L$/)).toBeTruthy();
    expect(screen.getByText("75.20")).toBeTruthy();
    expect(screen.getByText("138.26")).toBeTruthy();
  });

  it("keeps short activity honest for pending trades, failed dropped-only waivers, and missing history", () => {
    selectLeague();
    const overview = dashboardOverview() as any;
    overview.tradeHistory.trades = [{
      id: "trade-pending",
      status: "PENDING",
      week: 3,
      occurredAt: "2026-09-18T12:00:00Z",
      teams: [{
        teamId: selectedTeamId,
        providerTeamId: "1",
        teamName: "TDs Are For Chumps",
        received: [{ kind: "PLAYER", displayName: "Denzel Boston" }],
        sent: [],
      }],
    }];
    overview.waiverHistory.transactions = [{
      id: "waiver-failed",
      type: "WAIVER",
      status: "FAILED",
      week: 4,
      occurredAt: "2026-09-19T12:00:00Z",
      teams: [{
        teamId: selectedTeamId,
        providerTeamId: "1",
        teamName: "TDs Are For Chumps",
        added: [],
        dropped: [{ kind: "PLAYER", displayName: "George Holani" }],
      }],
    }];
    mocks.overviewResult = { data: overview, isLoading: false, error: null };
    const view = render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    const activityHeading = screen.getByRole("heading", { name: "Recent Activity" });
    const activityCard = activityHeading.closest("article") ?? activityHeading.parentElement?.parentElement;
    expect(within(activityCard as HTMLElement).getByText(/Latest trade/i).parentElement?.textContent).toMatch(/Pending/i);
    const waiverActivity = within(activityCard as HTMLElement).getByText(/Latest waiver activity/i).closest("section");
    expect(waiverActivity?.textContent).toMatch(/Failed/i);
    expect(waiverActivity?.textContent).toContain("TDs Are For Chumps");
    expect(waiverActivity?.textContent).toContain("George Holani");
    expect(screen.queryByText(/completed acquisition/i)).toBeNull();

    overview.tradeHistory = { availability: "UNAVAILABLE", trades: [] };
    overview.waiverHistory = { availability: "UNAVAILABLE", transactions: [] };
    mocks.overviewResult = { data: overview, isLoading: false, error: null };
    view.rerender(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    expect(screen.getByText(/Trade history unavailable/i)).toBeTruthy();
    expect(screen.getByText(/Waiver history unavailable/i)).toBeTruthy();
  });

  it("never enables overview or rankings for an unknown or unowned URL league", () => {
    mocks.search = "?league=league-not-owned";
    mocks.overviewResult = { data: dashboardOverview(), isLoading: false, error: null };
    mocks.powerResult = { data: dashboardPower(), isLoading: false, error: null };
    render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    expect((mocks.overview.mock.calls[0][1] as any).query.enabled).toBe(false);
    expect((mocks.power.mock.calls[0][1] as any).query.enabled).toBe(false);
    expect(mocks.overview.mock.calls[0][0]).toBe("");
    expect(mocks.power.mock.calls[0][0]).toBe("");
    expect(screen.queryByRole("link", { name: /Open League Hub/i })).toBeNull();
    expect(screen.queryByText("#4")).toBeNull();
  });

  it("reacts to URL navigation without persisting selection", () => {
    const view = render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    expect((mocks.overview.mock.calls.at(-1)?.[1] as any).query.enabled).toBe(false);

    mocks.search = `?league=${leagueId}`;
    view.rerender(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    expect((mocks.overview.mock.calls.at(-1)?.[1] as any).query.enabled).toBe(true);
    expect(screen.getByRole("link", { name: /Open League Hub/i }).getAttribute("href")).toBe(`/leagues/${leagueId}`);

    mocks.search = "";
    view.rerender(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    expect((mocks.overview.mock.calls.at(-1)?.[1] as any).query.enabled).toBe(false);
    expect(screen.queryByRole("link", { name: /Open League Hub/i })).toBeNull();
  });

  it("uses distinct private query keys after an account switch", () => {
    selectLeague();
    const view = render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    mocks.auth.userId = "second-user";
    view.rerender(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    expect((mocks.list.mock.calls[0][0] as any).query.queryKey).toEqual(
      ["clerk-user", "home-user", "/api/leagues"],
    );
    expect((mocks.list.mock.calls.at(-1)?.[0] as any).query.queryKey).toEqual(
      ["clerk-user", "second-user", "/api/leagues"],
    );
    expect((mocks.overview.mock.calls.at(-1)?.[1] as any).query.queryKey).toEqual(
      ["clerk-user", "second-user", `/api/leagues/${leagueId}/overview`],
    );
    expect((mocks.power.mock.calls.at(-1)?.[1] as any).query.queryKey).toEqual(
      ["clerk-user", "second-user", `/api/leagues/${leagueId}/power-rankings`],
    );
  });

  it("shows accessible loading, no-leagues, and safe retry states", () => {
    mocks.listResult = {
      data: undefined,
      isLoading: true,
      error: null,
      isFetching: true,
      refetch: mocks.refetchList,
    };
    const view = render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    expect(screen.getByRole("status", { name: /Loading your leagues/i })).toBeTruthy();
    expect(screen.queryByText("No leagues yet")).toBeNull();

    showList([]);
    view.rerender(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    expect(screen.getByText("No leagues yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add League" }).getAttribute("href")).toBe("/leagues/add");
    expect(screen.getByRole("link", { name: /View My Leagues/i }).getAttribute("href")).toBe("/leagues");

    showList([], { error: new Error("private SQL stack"), isFetching: false });
    view.rerender(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/private SQL stack/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetchList).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])("hides retained list cache after list access fails with %s", status => {
    showList([makeLeague()], { error: { status } });
    render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText("The Iron Throne")).toBeNull();
    expect(screen.queryByText("TDs Are For Chumps")).toBeNull();
  });

  it.each([401, 403])("hides retained selected-league analytics after access fails with %s", status => {
    selectLeague();
    mocks.overviewResult = { data: dashboardOverview(), isLoading: false, error: { status } };
    mocks.powerResult = { data: dashboardPower(), isLoading: false, error: { status } };
    render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText("#4")).toBeNull();
    expect(screen.queryByText("Average Fantasy Team")).toBeNull();
  });

  it("keeps overview and ranking failures isolated with their own retries", () => {
    selectLeague();
    mocks.overviewResult = {
      data: dashboardOverview(),
      isLoading: false,
      error: new Error("private overview detail"),
      isFetching: false,
      refetch: mocks.refetchOverview,
    };
    const view = render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    expect(screen.getByRole("alert").textContent).toMatch(/Unable to load this league/i);
    expect(screen.queryByText(/private overview detail/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetchOverview).toHaveBeenCalledTimes(1);

    mocks.overviewResult = {
      data: dashboardOverview(), isLoading: false, error: null, isFetching: false,
      refetch: mocks.refetchOverview,
    };
    mocks.powerResult = {
      data: undefined,
      isLoading: false,
      error: new Error("private rankings detail"),
      isFetching: false,
      refetch: mocks.refetchPower,
    };
    view.rerender(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    const rankingAlert = screen.getByRole("alert");
    expect(rankingAlert.textContent).toMatch(/ranking/i);
    expect(rankingAlert.textContent).not.toMatch(/private rankings detail/i);
    fireEvent.click(within(rankingAlert).getByRole("button", { name: /Retry rankings/i }));
    expect(mocks.refetchPower).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Power ranking unavailable/i)).toBeTruthy();
    expect(screen.getByText(/Week 2/i)).toBeTruthy();
  });

  it("hides all retained personalized content while auth is unresolved", () => {
    mocks.auth.isLoaded = false;
    render(<Home />);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.overview).not.toHaveBeenCalled();
    expect(mocks.power).not.toHaveBeenCalled();
    expect(screen.queryByText("The Iron Throne")).toBeNull();
    expect(screen.getByRole("heading", { name: /The ultimate edge for your entire season/i })).toBeTruthy();
  });

  it("removes retained private content immediately when authentication is lost", () => {
    selectLeague();
    const view = render(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);

    expect(screen.getByText("#4")).toBeTruthy();

    mocks.auth.userId = null;
    view.rerender(<Dashboard explicitLeagueId={getExplicitLeagueId()} />);
    expect(screen.queryByText("#4")).toBeNull();
  });
});