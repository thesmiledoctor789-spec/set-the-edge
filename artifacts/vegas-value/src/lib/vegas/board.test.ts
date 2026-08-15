import { describe, expect, it } from "vitest";
import { buildVegasValueBoard } from "@/lib/vegas/board";
import { buildLeague } from "@/lib/scoring/league";
import { makePlayerKey } from "@/lib/market/marketModels";
import { buildConsensus } from "@/lib/props/propsFixture";
import { BASE_POOL } from "@/lib/market/playerPool";
import type { PropsPlayer, BookLine } from "@/lib/props/propsModels";

function bk(line: number): BookLine {
  return {
    sportsbook: "DK",
    line,
    overOdds: -110,
    underOdds: -110,
    lastUpdated: "2026-08-01T00:00:00.000Z",
    source: "seed",
  };
}

// Two real pool players, one WITH markets and one WITHOUT.
const gibbs = BASE_POOL.find((p) => p.name === "Jahmyr Gibbs")!;
const bijan = BASE_POOL.find((p) => p.name === "Bijan Robinson")!;

const props: PropsPlayer[] = [
  {
    playerKey: makePlayerKey("Jahmyr Gibbs", "DET", "RB"),
    name: "Jahmyr Gibbs",
    position: "RB",
    nflTeam: "DET",
    markets: {
      rushYds: buildConsensus([bk(1100)]),
      rushTds: buildConsensus([bk(10)]),
      receptions: buildConsensus([bk(50)]),
      recYds: buildConsensus([bk(400)]),
    },
  },
  // Bijan intentionally OMITTED from props → no markets.
];

describe("board — player-level fallback prohibited", () => {
  it("excludes players with NO markets from Vegas rankings", () => {
    const { players, noMarketPlayers } = buildVegasValueBoard({
      props,
      datasets: {},
      fallbackPlatform: "draftiqu",
      league: buildLeague({ scoring: "Half PPR" }),
    });

    // Only the player WITH markets is ranked.
    expect(players.some((p) => p.name === "Jahmyr Gibbs")).toBe(true);
    expect(players.some((p) => p.name === "Bijan Robinson")).toBe(false);

    // Bijan appears in the segregated no-market list instead.
    const noMarketKeys = new Set(noMarketPlayers.map((p) => p.playerKey));
    expect(noMarketKeys.has(bijan.playerKey)).toBe(true);
    expect(noMarketKeys.has(gibbs.playerKey)).toBe(false);
  });

  it("never places a no-market player into disagreement/comparison output", () => {
    const { players } = buildVegasValueBoard({
      props,
      datasets: {},
      fallbackPlatform: "draftiqu",
      league: buildLeague({ scoring: "Half PPR" }),
    });
    // No ranked player is the no-market player.
    expect(players.find((p) => p.playerKey === bijan.playerKey)).toBeUndefined();
    // Every ranked player has at least one real market-derived stat.
    for (const p of players) {
      const vegasCount = Object.values(p.statSources).filter(
        (s) => s === "vegas",
      ).length;
      expect(vegasCount).toBeGreaterThan(0);
    }
  });
});
