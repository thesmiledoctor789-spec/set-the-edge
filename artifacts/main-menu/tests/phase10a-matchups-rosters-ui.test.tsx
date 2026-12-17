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
  expect(screen.getByText("115")).toBeTruthy();
  expect(screen.queryByText("100")).toBeNull();
  rerender(<LeaguePlayerValue player={{ ...player, marketValue: 0, draftIquMarketValue: 0 }} />);
  expect(screen.getByText("0")).toBeTruthy();
  expect(player.providerMarketValue).toBe(100);
});

function chooseWeek(week: number) {
  const selector = screen.getByTestId("select-matchup-week");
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

describe("Phase 10A Matchups - persisted Iron Throne data", () => {
  it("starts on the observed week and also offers the weeks still to come", () => {
    render(<LeagueMatchupsTab overview={ironThroneOverview} />);

    const selector = screen.getByTestId("select-matchup-week");
    expect((selector as HTMLSelectElement).value).toBe("2");
    // Weeks still to come are offered too (their matchups come from projections), through week 17.
    expect(within(selector).queryByText(/week 3/i)).not.toBeNull();
    expect(within(selector).queryByText(/week 18/i)).toBeNull();
    expect((screen.getByRole("button", { name: /previous week/i }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: /next week/i }) as HTMLButtonElement).disabled).toBe(false);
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
    expect(screen.getAllByText(/TDs Are For Chumps/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Joe Pickem/).length).toBeGreaterThan(0);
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

});

describe("Phase 10A Rosters - persisted players and market-value semantics", () => {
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

});