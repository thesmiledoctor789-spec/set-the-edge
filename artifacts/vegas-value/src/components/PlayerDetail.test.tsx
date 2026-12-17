import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { PlayerDetail } from "@/components/PlayerDetail";
import type { BoardPlayer } from "@/lib/vegas/board";
import type { PropsPlayer } from "@/lib/props/propsModels";
import type { StatSource } from "@/lib/vegas/projectionEngine";
import type { ProjectionStats } from "@/lib/scoring/types";
import { buildConsensus } from "@/lib/props/propsFixture";

// RB player: rushing from Vegas, receptions from platform fallback, and
// receivingYards genuinely UNAVAILABLE. Complete stat table must show all
// six RB scoring stats with the correct source tags.
const statSources = {
  passingYards: "unavailable",
  passingTds: "unavailable",
  interceptions: "unavailable",
  passingAttempts: "unavailable",
  completions: "unavailable",
  rushingAttempts: "unavailable",
  rushingYards: "vegas",
  rushingTds: "vegas",
  receptions: "platform_fallback",
  receivingTargets: "unavailable",
  receivingYards: "unavailable",
  receivingTds: "platform_fallback",
  fumblesLost: "platform_fallback",
} as Record<keyof ProjectionStats, StatSource>;

const player: BoardPlayer = {
  playerKey: "test|SF|RB",
  name: "Test Back",
  position: "RB",
  nflTeam: "SF",
  stats: {
    rushingYards: 1100,
    rushingTds: 9,
    receptions: 55,
    receivingTds: 2,
    fumblesLost: 1,
    // receivingYards intentionally ABSENT (unavailable).
  },
  statSources,
  fantasyPoints: 210,
  coverage: {
    vegasStatCount: 2,
    fallbackStatCount: 3,
    unavailableStatCount: 1,
    scoringStatCount: 6,
  },
  vor: 40,
  replacementBaseline: 0,
  overallRank: 5,
  positionRank: 3,
  draftValueOverallRank: 5,
  draftValuePositionRank: 3,
  comparisons: {},
};

const propsPlayer: PropsPlayer = {
  playerKey: "test|SF|RB",
  name: "Test Back",
  position: "RB",
  nflTeam: "SF",
  markets: {
    rushYds: {
      ...buildConsensus([
        {
          sportsbook: "DraftKings",
          line: 1100,
          overOdds: -110,
          underOdds: -110,
          lastUpdated: "2026-08-01T00:00:00.000Z",
          source: "odds_api",
        },
      ]),
    },
  },
};

afterEach(cleanup);

describe("PlayerDetail - complete final stat table", () => {
  it("renders every RB scoring stat with its source tag", () => {
    render(
      <PlayerDetail
        player={player}
        propsPlayer={propsPlayer}
        focusPlatform="sleeper"
        onClose={() => {}}
      />,
    );
    // All six RB scoring stats present as rows.
    for (const field of [
      "rushingYards",
      "rushingTds",
      "receptions",
      "receivingYards",
      "receivingTds",
      "fumblesLost",
    ]) {
      expect(screen.getByTestId(`stat-row-${field}`)).toBeTruthy();
    }

    // Vegas-sourced stat shows a VEGAS tag + its value.
    const rushYds = screen.getByTestId("stat-row-rushingYards");
    expect(within(rushYds).getByText(/Vegas/i)).toBeTruthy();
    expect(within(rushYds).getByText("1,100")).toBeTruthy();

    // Fallback stat shows the platform-fallback tag.
    const rec = screen.getByTestId("stat-row-receptions");
    expect(within(rec).getByText(/fallback/i)).toBeTruthy();

    // Unavailable stat shows "Unavailable" and a dash value (not 0).
    const recYds = screen.getByTestId("stat-row-receivingYards");
    expect(within(recYds).getByText(/Unavailable/i)).toBeTruthy();
    expect(within(recYds).getByText("-")).toBeTruthy();
  });

  it("shows coverage as X/Y stats", () => {
    render(
      <PlayerDetail
        player={player}
        propsPlayer={propsPlayer}
        focusPlatform="sleeper"
        onClose={() => {}}
      />,
    );
    expect(screen.getByText(/5\/6 stats/)).toBeTruthy();
  });

  it("shows each book's stored source label in the market breakdown", () => {
    render(
      <PlayerDetail
        player={player}
        propsPlayer={propsPlayer}
        focusPlatform="sleeper"
        onClose={() => {}}
      />,
    );
    // BookLine.source === "odds_api" → "Odds API" label.
    expect(screen.getByText(/Odds API/)).toBeTruthy();
  });
});
