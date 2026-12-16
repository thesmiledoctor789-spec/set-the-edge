// Beta-testing correction regression suite (spec section 16 items 4,6,7,8,9,21).
// Covers: platform ADP comparison correctness (the Ja'Marr Chase / McBride
// zero-bug), Sleeper + ESPN comparisons, Yahoo unavailable, Set the Edge removed
// entirely, and the Draft Profile still using the VOR/scarcity metric.
import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { buildVegasValueBoard } from "@/lib/vegas/board";
import { buildLeague } from "@/lib/scoring/league";
import { makePlayerKey } from "@/lib/market/marketModels";
import type {
  AdpEntry,
  PlatformDataset,
  PlatformId,
} from "@/lib/market/marketModels";
import { PLATFORMS } from "@/lib/market/marketModels";
import { buildConsensus } from "@/lib/props/propsFixture";
import type { BookLine, PropsPlayer } from "@/lib/props/propsModels";

function bk(line: number): BookLine {
  return {
    sportsbook: "DK",
    line,
    overOdds: -110,
    underOdds: -110,
    lastUpdated: "2026-08-01T00:00:00.000Z",
    source: "odds_api",
  };
}

// Four REAL pool WRs (must exist in BASE_POOL to be ranked) with sportsbook
// markets whose Vegas FP order is index 0 > 1 > 2 > 3. Ja'Marr Chase is the
// top Vegas WR — the actual beta-test player that displayed a spurious 0.
const WRS = [
  { name: "Ja'Marr Chase", team: "CIN", recYds: 1500, recTds: 12, rec: 100 },
  { name: "Puka Nacua", team: "LAR", recYds: 1300, recTds: 10, rec: 90 },
  { name: "Jaxon Smith-Njigba", team: "SEA", recYds: 1100, recTds: 8, rec: 80 },
  { name: "Amon-Ra St. Brown", team: "DET", recYds: 900, recTds: 6, rec: 70 },
];

const props: PropsPlayer[] = WRS.map((w) => ({
  playerKey: makePlayerKey(w.name, w.team, "WR"),
  name: w.name,
  position: "WR",
  nflTeam: w.team,
  markets: {
    recYds: buildConsensus([bk(w.recYds)]),
    recTds: buildConsensus([bk(w.recTds)]),
    receptions: buildConsensus([bk(w.rec)]),
  },
}));

function key(i: number): string {
  return makePlayerKey(WRS[i].name, WRS[i].team, "WR");
}

function adpDataset(
  platform: PlatformId,
  order: number[], // WR indices in ADP order (best first)
): PlatformDataset {
  const adp: AdpEntry[] = order.map((idx, i) => ({
    playerKey: key(idx),
    name: WRS[idx].name,
    position: "WR",
    nflTeam: WRS[idx].team,
    adp: i + 1,
  }));
  return {
    platform,
    scoring: "Half PPR",
    lastUpdated: new Date().toISOString(),
    adp,
    projections: [],
  };
}

const league = buildLeague({ scoring: "Full PPR", size: 12 });

describe("regression — platform ADP comparison correctness", () => {
  it("computes the correct signed diff and never shows a spurious 0 (Chase-style)", () => {
    // Vegas WR order: A,B,C,D (WR1..WR4).
    // Sleeper ADP order: B,A,C,D → A is Sleeper WR2 but Vegas WR1.
    const datasets = {
      sleeper: adpDataset("sleeper", [1, 0, 2, 3]),
    };
    const { players } = buildVegasValueBoard({
      props,
      datasets,
      fallbackPlatform: "sleeper",
      league,
    });
    const byKey = new Map(players.map((p) => [p.playerKey, p]));
    const a = byKey.get(key(0))!; // Alpha: Vegas WR1
    // Vegas WR1, Sleeper WR2 → difference = 2 − 1 = +1 (value), NOT 0.
    expect(a.positionRank).toBe(1);
    expect(a.comparisons.sleeper!.platformPositionRank).toBe(2);
    expect(a.comparisons.sleeper!.difference).toBe(1);
    expect(a.comparisons.sleeper!.difference).not.toBe(0);
    expect(a.comparisons.sleeper!.direction).toBe("value");

    // Bravo: Vegas WR2, Sleeper WR1 → -1 overpriced.
    const b = byKey.get(key(1))!;
    expect(b.comparisons.sleeper!.difference).toBe(-1);
    expect(b.comparisons.sleeper!.direction).toBe("overpriced");
  });

  it("supports Sleeper AND ESPN comparisons independently", () => {
    const datasets = {
      sleeper: adpDataset("sleeper", [1, 0, 2, 3]), // A = WR2
      espn: adpDataset("espn", [0, 1, 2, 3]), // A = WR1 (matches Vegas)
    };
    const { players } = buildVegasValueBoard({
      props,
      datasets,
      fallbackPlatform: "sleeper",
      league,
    });
    const a = players.find((p) => p.playerKey === key(0))!;
    expect(a.comparisons.sleeper!.difference).toBe(1); // Vegas higher
    expect(a.comparisons.espn!.difference).toBe(0); // genuinely matches
    expect(a.comparisons.espn!.direction).toBe("neutral");
  });

  it("Yahoo has no dataset → comparison is unavailable (never 0)", () => {
    const datasets = { sleeper: adpDataset("sleeper", [0, 1, 2, 3]) };
    const { players } = buildVegasValueBoard({
      props,
      datasets,
      fallbackPlatform: "sleeper",
      league,
    });
    const a = players[0];
    expect(a.comparisons.yahoo).toBeUndefined();
    // And Yahoo is registered but flagged unavailable in the platform registry.
    const yahoo = PLATFORMS.find((p) => p.id === "yahoo")!;
    expect(yahoo.available).toBe(false);
  });
});

describe("regression — Draft Profile still uses VOR/scarcity (separate metric)", () => {
  it("draft-value ranks are present and independent of pure Vegas ranks", () => {
    const datasets = { sleeper: adpDataset("sleeper", [0, 1, 2, 3]) };
    const { players } = buildVegasValueBoard({
      props,
      datasets,
      fallbackPlatform: "sleeper",
      league,
    });
    for (const p of players) {
      expect(typeof p.vor).toBe("number");
      expect(typeof p.draftValueOverallRank).toBe("number");
      expect(p.draftValueOverallRank).toBeGreaterThan(0);
      expect(typeof p.replacementBaseline).toBe("number");
    }
  });
});

describe("regression — Set the Edge ADP completely removed", () => {
  it("has no 'draftiqu' platform in the registry", () => {
    expect(PLATFORMS.some((p) => p.id === "draftiqu")).toBe(false);
  });

  it("source tree has no 'draftiqu' PlatformId literal and no Set the Edge dataset builder", () => {
    // grep-level guard. A Set the Edge *platform* means a "draftiqu" string
    // literal (used as a PlatformId key) or a buildDraftIQuDataset function.
    // The stat-fallback helper (buildDraftIQuProjection) and explanatory
    // comments are allowed — they carry no ADP/platform semantics.
    const literals = execSync(
      "grep -rnoE \"[\\\"']draftiqu[\\\"']\" src --include=*.ts --include=*.tsx --exclude=regression.test.ts || true",
      { cwd: process.cwd(), encoding: "utf8" },
    )
      .split("\n")
      .filter((l) => l.trim().length > 0);
    expect(literals).toEqual([]);

    const datasetBuilder = execSync(
      "grep -rnE \"buildDraftIQuDataset\" src --include=*.ts --include=*.tsx --exclude=regression.test.ts || true",
      { cwd: process.cwd(), encoding: "utf8" },
    )
      .split("\n")
      .filter((l) => l.trim().length > 0);
    expect(datasetBuilder).toEqual([]);
  });
});
