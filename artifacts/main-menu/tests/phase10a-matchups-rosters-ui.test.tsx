import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { LeagueMatchupsTab } from "@/components/league/LeagueMatchupsTab";
import { LeagueRostersTab } from "@/components/league/LeagueRostersTab";
import { LeaguePlayerValue } from "@/components/league/LeaguePlayerValue";
import {
  cloneIronThroneOverview,
  ironThroneMatchups,
  ironThroneOverview,
} from "./phase10a-real-fixtures";

afterEach(cleanup);

it("shared roster/trade/waiver value display uses the league TE premium rather than the raw provider quote", () => {
  const player = { marketValueStatus: "VALUE" as const, providerMarketValue: 100, marketValue: 114.9, draftIquMarketValue: 114.9 };
  const { rerender } = render(<LeaguePlayerValue player={player} />);
  expect(screen.getByText("$114.9")).toBeTruthy();
  expect(screen.queryByText("$100")).toBeNull();
  rerender(<LeaguePlayerValue player={{ ...player, marketValue: 0, draftIquMarketValue: 0 }} />);
  expect(screen.getByText("$0")).toBeTruthy();
  expect(player.providerMarketValue).toBe(100);
});

function chooseWeek(week: number) {
  const selector = screen.getByRole("combobox", { name: /week/i });
  fireEvent.change(selector, { target: { value: String(week) } });
}

function matchupCards() {
  return screen.getAllByTestId(/^matchup-/);
}

function chooseRosterTeam(teamName: string) {
  const selector = screen.getByRole("combobox");
  fireEvent.click(selector);
  fireEvent.click(screen.getByRole("option", { name: new RegExp(teamName, "i") }));
}

describe("Phase 10A Matchups — persisted Iron Throne data", () => {
  it("starts on the observed week and only offers persisted previous/current weeks", () => {
    render(<LeagueMatchupsTab overview={ironThroneOverview} />);

    const selector = screen.getByRole("combobox", { name: /week/i });
    expect((selector as HTMLSelectElement).value).toBe("2");
    expect(
      within(selector).queryByRole("option", { name: /week 3/i }),
    ).toBeNull();
    expect((screen.getByRole("button", { name: /previous week/i }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: /next week/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(matchupCards()).toHaveLength(7);
  });

  it("navigates to Week 1 and preserves all seven persisted pairings, stable IDs, and exact scores", () => {
    render(<LeagueMatchupsTab overview={ironThroneOverview} />);
    chooseWeek(1);

    expect(matchupCards()).toHaveLength(7);
    for (const matchup of ironThroneMatchups.filter((item) => item.week === 1)) {
      const card = screen.getByTestId(`matchup-${matchup.id}`);
      expect(card.textContent).toContain(matchup.participants[0]!.teamName);
      expect(card.textContent).toContain(matchup.participants[1]!.teamName);
      expect(card.textContent).toContain(matchup.participants[0]!.score!.toFixed(2));
      expect(card.textContent).toContain(matchup.participants[1]!.score!.toFixed(2));
      expect(card.textContent).not.toContain("undefined");
    }
    expect(screen.getByText(/TDs Are For Chumps/)).toBeTruthy();
    expect(screen.getByText(/Joe Pickem/)).toBeTruthy();
  });

  it("uses effective finalization rather than raw provider state for winner/loser labels", () => {
    render(<LeagueMatchupsTab overview={ironThroneOverview} />);
    chooseWeek(1);

    const selectedCard = screen.getByTestId("matchup-mu_25475ba9820b38cb2d4e4ba48f86928c");
    expect(within(selectedCard).getByText("L")).toBeTruthy();
    expect(within(selectedCard).getByText("W")).toBeTruthy();
    expect(within(selectedCard).getByText(/final|complete/i)).toBeTruthy();
    expect(within(selectedCard).getByText(/Your matchup|selected/i)).toBeTruthy();
  });

  it("renders zero scores as real persisted zeros and does not fabricate W/L for an unfinalized week", () => {
    render(<LeagueMatchupsTab overview={ironThroneOverview} />);

    for (const card of matchupCards()) {
      expect(card.textContent).toContain("0.00");
      expect(within(card).queryByText("W")).toBeNull();
      expect(within(card).queryByText("L")).toBeNull();
      expect(within(card).queryByText("T")).toBeNull();
      expect(card.textContent).toMatch(/undecided|unknown|in progress/i);
    }
  });

  it("does not infer a winner from unequal scores when effective finalization is UNKNOWN", () => {
    const overview = cloneIronThroneOverview();
    const pending = overview.matchups.find((matchup) => matchup.week === 2)!;
    pending.participants[0]!.score = 99;
    pending.participants[0]!.points = 99;
    pending.participants[1]!.score = 1;
    pending.participants[1]!.points = 1;

    render(<LeagueMatchupsTab overview={overview} />);

    const card = screen.getByTestId(`matchup-${pending.id}`);
    expect(card.textContent).toContain("99.00");
    expect(card.textContent).toContain("1.00");
    expect(within(card).queryByText("W")).toBeNull();
    expect(within(card).queryByText("L")).toBeNull();
  });

  it("handles a tie from the persisted participant result and never identifies a malformed one-sided matchup as a win", () => {
    const overview = cloneIronThroneOverview();
    const tie = overview.matchups[1]!;
    tie.effectiveFinalization = {
      completionState: "COMPLETE",
      cutoffPassed: true,
      sameSeason: true,
      structurallyValid: true,
      invalidatesSos: false,
      invalidReason: null,
    };
    tie.participants.forEach((participant) => {
      participant.score = 101.25;
      participant.points = 101.25;
      participant.result = "TIE";
    });
    const malformed = overview.matchups[0]!;
    malformed.participants = [malformed.participants[0]!];
    malformed.effectiveFinalization!.structurallyValid = false;
    malformed.effectiveFinalization!.invalidReason = "Expected exactly two participants";

    render(<LeagueMatchupsTab overview={overview} />);
    chooseWeek(1);

    const tieCard = screen.getByTestId(`matchup-${tie.id}`);
    expect(within(tieCard).getAllByText("T", { exact: true })).toHaveLength(2);
    const malformedCard = screen.getByTestId(`matchup-${malformed.id}`);
    expect(malformedCard.textContent).toMatch(/opponent unavailable|incomplete|invalid/i);
    expect(within(malformedCard).queryByText("W")).toBeNull();
    expect(within(malformedCard).queryByText("L")).toBeNull();
  });

  it("makes matchup expansion keyboard/accessibility state explicit", () => {
    render(<LeagueMatchupsTab overview={ironThroneOverview} />);
    chooseWeek(1);
    const expandable = screen.getByTestId(
      "expand-matchup-mu_2ffaac7525275b93ed8c19c6d08766ee",
    );
    expect(expandable).toBeTruthy();
    expect(expandable?.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(expandable!);
    expect(expandable?.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/persisted matchup|observed lineup/i)).toBeTruthy();
    expect(screen.getByText("Dalton Kincaid")).toBeTruthy();
  });
});

describe("Phase 10A Rosters — persisted players and market-value semantics", () => {
  it("starts with the selected team and shows real player identity without manager/account identifiers", () => {
    render(<LeagueRostersTab overview={ironThroneOverview} />);

    expect(
      screen.getByRole("combobox", { name: "Browse team roster" }).textContent,
    ).toMatch(/TDs Are For Chumps/);
    expect(screen.getByText("TreVeyon Henderson")).toBeTruthy();
    expect(screen.getByText("Denzel Boston")).toBeTruthy();
    expect(screen.queryByText("TheFantasyFootballNerd")).toBeNull();
    expect(screen.queryByText("user-a")).toBeNull();
  });

  it("resets a browsed roster to the saved selected team when league context changes", () => {
    const view = render(<LeagueRostersTab overview={ironThroneOverview} />);
    chooseRosterTeam("Average Fantasy Team");
    expect(screen.getByText("Juwan Johnson")).toBeTruthy();

    const next = cloneIronThroneOverview();
    next.league = {
      ...next.league,
      id: "another-league",
      access: {
        ...next.league.access,
        selectedTeamId: next.teams.find((team) => team.name === "Roster 13")!.id,
      },
    };
    view.rerender(<LeagueRostersTab overview={next} />);
    expect(screen.getByText("Ryan Flournoy")).toBeTruthy();
    expect(screen.queryByText("Juwan Johnson")).toBeNull();
  });

  it("separates starters and bench, and conditionally reveals IR/taxi sections only when persisted", () => {
    render(<LeagueRostersTab overview={ironThroneOverview} />);

    expect(screen.getByText(/Starters · Saved lineup/i)).toBeTruthy();
    expect(
      screen
        .getAllByRole("heading", { level: 4 })
        .some((heading) => heading.textContent?.startsWith("Bench")),
    ).toBe(true);
    const headings = screen.getAllByRole("heading", { level: 4 });
    expect(headings.some((heading) => /^Injured Reserve/i.test(heading.textContent ?? ""))).toBe(false);
    expect(headings.some((heading) => /^Taxi Squad/i.test(heading.textContent ?? ""))).toBe(false);

    // The selected roster has no IR player; selecting a roster with an
    // observed IR player below verifies the section is data-conditional.
    chooseRosterTeam("TDs Are For Chumps");
    expect(screen.getAllByRole("heading", { level: 4 }).some((heading) => /^Injured Reserve/i.test(heading.textContent ?? ""))).toBe(false);
    chooseRosterTeam("Roster 6");
    expect(screen.getAllByRole("heading", { level: 4 }).some((heading) => /^Injured Reserve/i.test(heading.textContent ?? ""))).toBe(true);
  });

  it("renders backend totals exactly, does not recalculate them from the visible subset, and credits Stats Guy freshness", () => {
    const overview = cloneIronThroneOverview();
    const selected = overview.rosters.find(
      (roster) => roster.teamId === overview.league.access.selectedTeamId,
    )!;
    selected.startingMarketValue = 99999;
    selected.benchMarketValue = 88888;
    selected.totalMarketValue = 123456;

    render(<LeagueRostersTab overview={overview} />);

    expect(screen.getByText(/99,999|\$99,999/)).toBeTruthy();
    expect(screen.getByText(/88,888|\$88,888/)).toBeTruthy();
    expect(screen.getByText(/123,456|\$123,456/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Stats Guy Fantasy/i })).toBeTruthy();
    expect(screen.getByText(/Provider values as of/i)).toBeTruthy();
  });

  it("preserves VALUE, NON_FACTOR, and K/DST exclusion semantics instead of displaying fake market values", () => {
    render(<LeagueRostersTab overview={ironThroneOverview} />);

    expect(screen.getByText("George Holani")).toBeTruthy();
    expect(screen.getAllByText(/Non-factor.*\$0/i).length).toBeGreaterThan(0);

    chooseRosterTeam("Average Fantasy Team");
    const defense = screen.getByText("New York Jets").closest("div");
    expect(defense?.textContent).toMatch(/excluded|not valued|—|-|\$0/i);
    expect(defense?.textContent).not.toMatch(/\$[1-9]\d*/);
  });

  it("does not invent points or historical lineups when persisted points are absent", () => {
    render(<LeagueRostersTab overview={ironThroneOverview} />);

    expect(screen.getByText("TreVeyon Henderson")).toBeTruthy();
    const playerRow = screen.getByTestId("player-rsp_1265d45a72c0549ca88046ffd64abef1");
    expect(playerRow.tagName).toBe("DETAILS");
    expect(playerRow.textContent).toMatch(/—|Points/);
    expect(playerRow.textContent).not.toMatch(/0\.00|points: 0/i);
    fireEvent.click(within(playerRow).getByText("TreVeyon Henderson"));
    expect(playerRow.textContent).toMatch(/not available in the persisted scoring-period data/i);
    expect(screen.queryByText(/reconstructed lineup/i)).toBeNull();
  });

  it("does not fabricate historical roster rows when only exact matchup evidence is available", () => {
    render(<LeagueRostersTab overview={ironThroneOverview} />);

    expect(screen.queryByText("Emeka Egbuka")).toBeNull();
    expect(screen.queryByText(/historical roster|reconstructed lineup/i)).toBeNull();
    expect(screen.getByText(/Week 2 points/i)).toBeTruthy();
  });

  it("does not fall back to another team's roster when the selected team has no persisted roster", () => {
    const overview = cloneIronThroneOverview();
    overview.rosters = overview.rosters.filter(
      (roster) => roster.teamId !== overview.league.access.selectedTeamId,
    );
    render(<LeagueRostersTab overview={overview} />);
    expect(screen.getByText(/no roster data for the selected team/i)).toBeTruthy();
    expect(screen.queryByText("Denzel Boston")).toBeNull();
  });

  it("surfaces stale snapshot freshness and safe empty/error states", () => {
    const stale = cloneIronThroneOverview();
    stale.rosters = [];
    render(<LeagueRostersTab overview={stale} />);
    expect(screen.getByText(/no rosters available/i)).toBeTruthy();

    cleanup();
    render(<LeagueRostersTab overview={ironThroneOverview} />);
    expect(screen.getByRole("status").textContent).toMatch(/stale/i);
  });

  it("does not silently accept malformed roster/player identity", () => {
    const overview = cloneIronThroneOverview();
    overview.rosters[0]!.players.push({
      ...overview.rosters[0]!.players[0]!,
      id: "malformed-player",
      displayName: null,
      providerPlayerId: null,
      canonicalPlayerId: null,
      resolutionStatus: "UNRESOLVED",
      marketValue: null,
      providerMarketValue: null,
      draftIQuMarketValue: null,
      marketValueStatus: "UNRESOLVED",
    });
    overview.rosters[0]!.players.push({
      ...overview.rosters[0]!.players[0]!,
      id: "invalid-market-value-player",
      displayName: "Invalid MV Row",
      rosterStatus: "BENCH",
      lineupStatus: "BENCH",
      marketValue: -1,
      providerMarketValue: -1,
      draftIquMarketValue: -1,
      marketValueStatus: "INVALID" as never,
    });

    render(<LeagueRostersTab overview={overview} />);
    expect(screen.queryByText("undefined")).toBeNull();
    expect(screen.queryByText("null")).toBeNull();
    expect(screen.getAllByText(/unresolved|identity unavailable|unknown player/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/invalid value/i)).toBeTruthy();
    expect(screen.queryByText(/\$-1/)).toBeNull();
  });
});