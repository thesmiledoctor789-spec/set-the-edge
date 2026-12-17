import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { LeagueOverview, LeagueOverviewMatchup } from "@workspace/api-client-react";

const mocks = vi.hoisted(() => ({
  auth: { userId: "user-a", isLoaded: true },
  powerRankings: vi.fn(),
  evaluate: vi.fn(),
}));

vi.mock("@clerk/react", () => ({ useAuth: () => mocks.auth }));
vi.mock("@workspace/api-client-react", () => ({
  customFetch: async () => ({}),
  getListRankingSetsQueryKey: () => ["/api/rankings/sets"],
  useListRankingSets: () => ({ data: undefined }),
  getGetPowerRankingsQueryKey: (id: string) => [`/api/leagues/${id}/power-rankings`],
  useGetPowerRankings: (...args: unknown[]) => mocks.powerRankings(...args),
  useEvaluateLeagueTrade: () => ({ mutateAsync: mocks.evaluate }),
}));
vi.mock("@workspace/access", () => ({
  useEntitlements: () => ({ entitlements: { isFounder: false, isPremium: true }, isPremium: true, isLoading: false }),
  UpgradePrompt: () => <div data-testid="upgrade-prompt" />,
}));

import { calculateLuck, formatAllPlay, formatLuck } from "@/components/league/luck/luck";
import { luckGraphicFileName, luckGraphicHeight } from "@/components/league/luck/luck-graphic";
import { LeagueLuckTab } from "@/components/league/LeagueLuckTab";
import { LeagueMatchupsTab } from "@/components/league/LeagueMatchupsTab";
import { LeagueOverviewTab } from "@/components/league/LeagueOverviewTab";
import { readFileSync } from "node:fs";
import { LeaguePowerRankingsTab } from "@/components/league/LeaguePowerRankingsTab";
import { LeagueTradesTab } from "@/components/league/LeagueTradesTab";
import { LeagueWaiversTab } from "@/components/league/LeagueWaiversTab";
import { cloneIronThroneOverview, ironThroneOverview } from "./phase10a-real-fixtures";
import { makePowerRankingsResponse } from "./power-rankings-fixtures";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const TEAMS = ["A", "B", "C", "D"];
/** scores[week][team] with pairings A-B and C-D every week. */
function league(scores: number[][], final = true): LeagueOverview {
  const matchups: LeagueOverviewMatchup[] = [];
  scores.forEach((week, index) => {
    for (const [x, y] of [[0, 1], [2, 3]] as const) {
      matchups.push({
        id: `w${index + 1}-${x}`, season: 2026, week: index + 1, matchupId: String(x), completionState: final ? "COMPLETE" : "UNKNOWN",
        participants: [x, y].map(team => ({ teamId: TEAMS[team]!, providerTeamId: String(team), teamName: `Team ${TEAMS[team]}`, points: week[team]!, customPoints: null, score: week[team]! })),
      });
    }
  });
  return {
    league: { id: "lg", name: "Test League", access: { selectedTeamId: "A" }, settings: {} },
    teams: TEAMS.map(id => ({ id, name: `Team ${id}`, managerName: null })),
    observedWeek: scores.length, standings: { rows: [] }, matchups, rosters: [],
    tradeHistory: { trades: [] }, waiverHistory: { transactions: [] },
  } as unknown as LeagueOverview;
}

describe("luck", () => {
  it("measures wins against an all-play record", () => {
    // Week 1: A 100 beats B 90, C 120 beats D 110. A wins despite the 3rd-best score.
    // Week 2: A 80 loses to B 85, C 130 beats D 70.
    const report = calculateLuck(league([[100, 90, 120, 110], [80, 85, 130, 70]]));
    const team = (id: string) => report.teams.find(row => row.teamId === id)!;

    expect(formatAllPlay(team("C"))).toBe("6-0");
    expect(team("C").expectedWins).toBeCloseTo(2);
    expect(team("C").luck).toBeCloseTo(0);
    // A: beat 1 of 3, then 1 of 3 → 0.67 deserved wins, 1 real win.
    expect(team("A").expectedWins).toBeCloseTo(2 / 3);
    expect(team("A").luck).toBeCloseTo(1 / 3);
    // D: second-best score in week 1 but lost, worst in week 2.
    expect(team("D").luck).toBeCloseTo(-2 / 3);
    expect(report.luckiest?.teamId).toBe("A");
    expect(report.unluckiest?.teamId).toBe("D");
    expect(report.best?.teamId).toBe("C");
    expect(report.averagePerWeek).toBeCloseTo(98.125);
    expect(report.lastWeek).toBe(2);
    // Luck always nets out to zero across the league.
    expect(report.teams.reduce((sum, row) => sum + row.luck, 0)).toBeCloseTo(0);
    expect(formatLuck(-2 / 3)).toBe("−0.7");
  });

  it("ignores games that aren't final", () => {
    expect(calculateLuck(league([[100, 90, 120, 110]], false)).teams).toHaveLength(0);
  });

  it("counts close games and weekly highs", () => {
    const report = calculateLuck(league([[100, 95, 120, 60]]));
    const a = report.teams.find(row => row.teamId === "A")!;
    expect([a.closeWins, a.closeLosses]).toEqual([1, 0]);
    expect(report.mostWeeklyHighs?.teamId).toBe("C");
  });

  it("works on a real synced league and sizes the graphic to the table", () => {
    const report = calculateLuck(ironThroneOverview);
    expect(report.teams.length).toBeGreaterThan(0);
    expect(report.teams.reduce((sum, row) => sum + row.luck, 0)).toBeCloseTo(0);
    expect(luckGraphicHeight(report)).toBeGreaterThan(report.teams.length * 58);
    expect(luckGraphicFileName("The Iron Throne!", 10)).toBe("the-iron-throne-luck-report-week-10.png");
  });

  it("shows the table, verdicts and a download button", () => {
    render(<LeagueLuckTab overview={league([[100, 90, 120, 110], [80, 85, 130, 70]])} />);
    const rows = within(screen.getByRole("table", { name: "Luck by team" })).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(rows[3]!.textContent).toContain("Team D");
    expect(rows[3]!.textContent).toContain("−0.7");
    expect(within(screen.getByTestId("luck-row-A")).getByText("You")).toBeTruthy();
    expect(screen.getByText("Luckiest")).toBeTruthy();
    expect(screen.getByTestId("download-luck-graphic")).toBeTruthy();
    // The graphic is drawn off-screen in the site theme: no preview and no theme picker on the page.
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  it("explains itself before any games are final", () => {
    render(<LeagueLuckTab overview={league([])} />);
    expect(screen.getByText("No finished games yet")).toBeTruthy();
  });
});

describe("Power Rankings", () => {
  it("shows only record, starter strength, points for and score", () => {
    mocks.powerRankings.mockReturnValue({ data: makePowerRankingsResponse(), isLoading: false, error: null });
    render(<LeaguePowerRankingsTab overview={league([[1, 2, 3, 4]])} />);
    const headers = within(screen.getByRole("table", { name: "Power Rankings" })).getAllByRole("columnheader").map(cell => cell.textContent);
    expect(headers).toEqual(["#", "Team", "Record", "Starter strength", "PF", "Score"]);
    expect(screen.queryByText(/Starter strength \d+%/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/stats ?guy|methodology|strength of schedule|points against/i);
  });

  it("holds back ranks until the rankings are ready", () => {
    mocks.powerRankings.mockReturnValue({ data: makePowerRankingsResponse({ status: "PARTIAL" }), isLoading: false, error: null });
    render(<LeaguePowerRankingsTab overview={league([[1, 2, 3, 4]])} />);
    expect(screen.getByRole("status").textContent).toMatch(/aren't ready yet/);
  });
});

describe("Matchups", () => {
  it("marks winners only when a game is final and opens lineups on click", () => {
    render(<LeagueMatchupsTab overview={league([[100, 90, 120, 110]])} />);
    const card = screen.getAllByTestId(/^matchup-/)[0]!;
    expect(within(card).getByText("Final")).toBeTruthy();
    expect(within(card).getByText("Winner")).toBeTruthy();
    const toggle = within(card).getByRole("button");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    cleanup();
    render(<LeagueMatchupsTab overview={league([[100, 90, 120, 110]], false)} />);
    expect(screen.queryByText("Winner")).toBeNull();
    expect(document.body.textContent).not.toMatch(/stats ?guy|persisted|finalized/i);
  });

  it("renders a real synced league", () => {
    render(<LeagueMatchupsTab overview={cloneIronThroneOverview()} />);
    expect(screen.getAllByTestId(/^matchup-/)).toHaveLength(7);
  });
});

describe("Trades and waivers", () => {
  const withRosters = () => {
    const overview = league([[1, 2, 3, 4]]);
    const player = (id: string, name: string, value: number) => ({
      id, canonicalPlayerId: id, providerPlayerId: id, displayName: name, position: "WR", rosterStatus: "STARTER",
      lineupStatus: "STARTER", marketValueStatus: "VALUE", draftIquMarketValue: value, marketValue: value, providerMarketValue: value,
    });
    (overview as unknown as { rosters: unknown[] }).rosters = [
      { teamId: "A", snapshotId: "s1", players: [player("p1", "Alpha One", 50)] },
      { teamId: "B", snapshotId: "s2", players: [player("p2", "Bravo Two", 20)] },
    ];
    return overview;
  };

  it("grades a trade in one line after tapping players", async () => {
    const side = (teamId: string, gets: string, received: number, sent: number) => ({
      teamId, gives: [], gets: [{ id: gets, name: gets, position: "WR", value: received }],
      valueSent: sent, valueReceived: received, raw: received - sent, rosterFit: 0, overall: received - sent, impact: "", explanations: [],
    });
    mocks.evaluate.mockResolvedValue({ teamA: side("A", "Bravo Two", 20, 50), teamB: side("B", "Alpha One", 50, 20), warnings: [] });
    render(<LeagueTradesTab overview={withRosters()} />);

    // Your team is preselected as team one.
    expect((screen.getByLabelText("Select Team A") as HTMLSelectElement).value).toBe("A");
    fireEvent.change(screen.getByLabelText("Select Team B"), { target: { value: "B" } });
    fireEvent.click(screen.getByRole("button", { name: /Alpha One/ }));
    fireEvent.click(screen.getByRole("button", { name: /Bravo Two/ }));

    await waitFor(() => expect(screen.getByTestId("trade-verdict").textContent).toBe("Team B wins big"));
    expect(mocks.evaluate).toHaveBeenCalledWith({ leagueId: "lg", data: { teamAId: "A", teamBId: "B", teamAGives: ["p1"], teamBGives: ["p2"] } });
    expect(screen.getByText("No trades yet")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/stats ?guy|adapted value|roster-fit|snapshot/i);
  });

  it("lists waiver moves as a simple feed", () => {
    const overview = league([[1, 2, 3, 4]]);
    (overview as unknown as { waiverHistory: unknown }).waiverHistory = { transactions: [{
      id: "t1", week: 3, occurredAt: "2026-09-20T12:00:00Z", type: "WAIVER", status: "COMPLETE", waiverBid: 12,
      teams: [{ teamId: "A", providerTeamId: "0", teamName: "Team A",
        added: [{ kind: "PLAYER", displayName: "New Guy", position: "RB", marketValueStatus: "VALUE", draftIquMarketValue: 9 }],
        dropped: [{ kind: "PLAYER", displayName: "Old Guy", position: "TE", marketValueStatus: "UNAVAILABLE" }] }],
    }] };
    render(<LeagueWaiversTab overview={overview} />);
    const row = screen.getByTestId("transaction-t1");
    expect(row.textContent).toContain("New Guy");
    expect(row.textContent).toContain("Old Guy");
    expect(row.textContent).toContain("$12 bid");
    expect(screen.getByText("1 move this season")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/stats ?guy|snapshot|transaction id/i);
  });
});

describe("Overview", () => {
  it("ranks teams and marks wins even when the league has no ranks and only a reviewed final state", () => {
    const overview = league([[100, 90, 120, 110], [80, 85, 130, 70], [0, 0, 0, 0]]);
    for (const matchup of overview.matchups) {
      const played = matchup.week < 3;
      (matchup as any).completionState = "UNKNOWN";
      (matchup as any).effectiveFinalization = { completionState: played ? "COMPLETE" : "UNKNOWN", structurallyValid: true, sameSeason: true };
    }
    (overview as any).standings = { rows: [
      { id: "sA", teamId: "A", teamName: "Team A", rank: null, wins: 1, losses: 1, ties: 0, pointsFor: 180 },
      { id: "sB", teamId: "B", teamName: "Team B", rank: null, wins: 1, losses: 1, ties: 0, pointsFor: 175 },
      { id: "sC", teamId: "C", teamName: "Team C", rank: null, wins: 2, losses: 0, ties: 0, pointsFor: 250 },
      { id: "sD", teamId: "D", teamName: "Team D", rank: null, wins: 0, losses: 2, ties: 0, pointsFor: 180 },
    ] };
    render(<LeagueOverviewTab overview={overview} onChangeTeam={() => {}} />);

    expect(screen.getByText("#2")).toBeTruthy();
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1).map(row => row.textContent);
    expect(rows).toEqual(["1Team C2-0250", "2Team AYou1-1180", "3Team B1-1175", "4Team D0-2180"]);
    const games = screen.getByText("Your games").parentElement!;
    expect(within(games).getAllByRole("listitem").map(item => item.textContent)).toEqual([
      expect.stringContaining("Upcoming"), expect.stringMatching(/^Wk 2L/), expect.stringMatching(/^Wk 1W/),
    ]);
  });

  it("has a route for every league tab", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    const page = readFileSync("src/pages/LeagueDetail.tsx", "utf8");
    const tabs = [...page.matchAll(/\{ value: "([a-z-]+)", label:/g)].map(match => match[1]!).filter(tab => tab !== "overview");
    expect(tabs).toContain("luck");
    for (const tab of tabs) expect(app).toContain(`path="/leagues/:id/${tab}"`);
  });
});
