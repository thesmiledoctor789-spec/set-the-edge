// BUG 2 regression guard: bye weeks must be team-derived, so every player on
// the same NFL team shares one bye. Also validates the canonical map itself
// (all 32 teams, valid 5-14 range, and the "no byes in week 12" rule for
// 2026).
import { describe, expect, it } from "vitest";
import {
  TEAM_BYE_WEEKS_2026,
  byeWeekForTeam,
} from "@/lib/draft/byeWeeks";
import { buildPlayerPool, resolveMarketData } from "@/lib/market/marketDataProvider";
import { defaultLeague } from "@/lib/league";

// The default (Set the Edge) resolution — the pool every draft flows through.
// Use a league that configures K/DST so the bye-week guarantee is exercised
// for those real players too.
const pool = buildPlayerPool(
  resolveMarketData({
    linkedPlatform: null,
    selection: null,
    format: "PPR",
  }),
  { ...defaultLeague, kSlots: 1, defSlots: 1 },
);

describe("canonical team bye-week map", () => {
  it("covers all 32 NFL teams", () => {
    expect(Object.keys(TEAM_BYE_WEEKS_2026)).toHaveLength(32);
  });

  it("assigns every team a bye within the valid 5-14 range", () => {
    for (const [team, bye] of Object.entries(TEAM_BYE_WEEKS_2026)) {
      expect(bye, `${team} bye ${bye} out of range`).toBeGreaterThanOrEqual(5);
      expect(bye, `${team} bye ${bye} out of range`).toBeLessThanOrEqual(14);
    }
  });

  it("has no team on bye in week 12 (no byes week 12 in 2026)", () => {
    const wk12 = Object.entries(TEAM_BYE_WEEKS_2026)
      .filter(([, bye]) => bye === 12)
      .map(([team]) => team);
    expect(wk12, `teams incorrectly on week 12 bye: ${wk12.join(", ")}`).toEqual(
      [],
    );
  });

  it("resolves unknown / free-agent teams to 0", () => {
    expect(byeWeekForTeam("")).toBe(0);
    expect(byeWeekForTeam("XYZ")).toBe(0);
  });
});

describe("resolved player pool bye weeks", () => {
  it("gives every player on a team the same team-derived bye", () => {
    const seen = new Map<string, number>();
    for (const p of pool) {
      if (!p.nflTeam) continue; // free agents carry no team bye
      const expected = byeWeekForTeam(p.nflTeam);
      const prior = seen.get(p.nflTeam);
      if (prior === undefined) {
        seen.set(p.nflTeam, p.byeWeek);
      } else {
        expect(
          p.byeWeek,
          `${p.name} (${p.nflTeam}) bye ${p.byeWeek} != team bye ${prior}`,
        ).toBe(prior);
      }
      expect(
        p.byeWeek,
        `${p.name} (${p.nflTeam}) bye ${p.byeWeek} != expected ${expected}`,
      ).toBe(expected);
    }
  });

  it("only contains NFL teams present in the canonical map", () => {
    const teams = new Set(pool.map((p) => p.nflTeam).filter(Boolean));
    for (const team of teams) {
      expect(
        TEAM_BYE_WEEKS_2026[team] ?? byeWeekForTeam(team),
        `pool team ${team} missing from canonical map`,
      ).toBeGreaterThan(0);
    }
  });
});
