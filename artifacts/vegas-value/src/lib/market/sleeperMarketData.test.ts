import { describe, expect, it } from "vitest";
import { syncSleeperMarketData } from "@/lib/market/sleeperMarketData";
import { BASE_POOL } from "@/lib/market/playerPool";

// Pick a real pool player to match against.
const target = BASE_POOL.find((p) => p.name === "Jahmyr Gibbs")!;

function mockFetch(rows: unknown): typeof fetch {
  return (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => rows,
    }) as Response) as unknown as typeof fetch;
}

describe("sleeper adapter - absent-field handling", () => {
  it("only sets stat fields the feed actually returned (absent ≠ zero)", async () => {
    const rows = [
      {
        player: {
          first_name: "Jahmyr",
          last_name: "Gibbs",
          position: "RB",
        },
        // Feed returns rushing + a GENUINE zero for TDs, but NO reception
        // fields at all (rec / rec_yd / rec_td absent).
        stats: {
          rush_yd: 1150,
          rush_td: 0,
          adp_half_ppr: 3,
        },
      },
    ];
    const ds = await syncSleeperMarketData("Half PPR", {
      fetchImpl: mockFetch(rows),
    });
    const entry = ds.projections.find((p) => p.playerKey === target.playerKey);
    expect(entry).toBeDefined();
    const stats = entry!.stats;

    // Present fields are set (including a genuine zero).
    expect(stats.rushingYards).toBe(1150);
    expect(stats.rushingTds).toBe(0);
    // 'rushingTds' is a real key with a real 0.
    expect("rushingTds" in stats).toBe(true);

    // Absent feed fields stay ABSENT — never coerced to 0.
    expect("receptions" in stats).toBe(false);
    expect("receivingYards" in stats).toBe(false);
    expect("receivingTds" in stats).toBe(false);
    expect(stats.receptions).toBeUndefined();
  });

  it("skips players whose Sleeper row has no stats object", async () => {
    const rows = [
      { player: { first_name: "Jahmyr", last_name: "Gibbs", position: "RB" } },
    ];
    const ds = await syncSleeperMarketData("Half PPR", {
      fetchImpl: mockFetch(rows),
    });
    expect(ds.projections).toHaveLength(0);
  });
});
