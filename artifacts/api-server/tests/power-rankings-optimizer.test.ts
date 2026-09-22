import { strict as assert } from "node:assert";
import { test } from "node:test";
import { optimizeStartingLineup } from "../src/lib/powerRankingsOptimizer";
import { OptimizerFlowError } from "../src/lib/optimizerFlow";

type Settings = Parameters<typeof optimizeStartingLineup>[0];
type Roster = Parameters<typeof optimizeStartingLineup>[1];

function settings(
  rosterPositions: string[] | null,
  counts: Partial<Record<"qbSlots" | "rbSlots" | "wrSlots" | "teSlots" | "flexSlots" | "kSlots" | "defSlots", number>> = {},
): Settings {
  return {
    id: "settings",
    revision: 1,
    scoringFormat: "Custom",
    pprValue: null,
    teamCount: 1,
    qbSlots: counts.qbSlots ?? 0,
    rbSlots: counts.rbSlots ?? 0,
    wrSlots: counts.wrSlots ?? 0,
    teSlots: counts.teSlots ?? 0,
    flexSlots: counts.flexSlots ?? 0,
    superflex: false,
    kSlots: counts.kSlots ?? 0,
    defSlots: counts.defSlots ?? 0,
    benchSpots: 8,
    values: rosterPositions === null ? {} : { rosterPositions },
    source: "local",
  } as Settings;
}

function player(
  canonicalPlayerId: string,
  position: string | null,
  rosterStatus: "STARTER" | "BENCH" | "IR" | "TAXI" = "BENCH",
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: `${canonicalPlayerId}-row`,
    canonicalPlayerId,
    providerPlayerId: `${canonicalPlayerId}-provider`,
    displayName: canonicalPlayerId,
    position,
    nflTeam: "TST",
    rosterStatus,
    lineupStatus: rosterStatus,
    resolutionStatus: "RESOLVED",
    ...extra,
  };
}

function roster(players: Array<Record<string, unknown>>): Roster {
  return {
    teamId: "team",
    snapshotId: "snapshot",
    capturedAt: new Date("2025-01-01T00:00:00.000Z"),
    scoringPeriod: 1,
    source: "local",
    players,
    slots: [],
  } as Roster;
}

function values(entries: Array<[string, number]>): ReadonlyMap<string, number> {
  return new Map(entries);
}

test("optimizes a standard 1QB lineup and keeps remaining eligible players on the bench", () => {
  const result = optimizeStartingLineup(
    settings(["QB", "RB", "WR", "TE", "FLEX", "BN"]),
    roster([
      player("qb", "QB"),
      player("rb", "RB"),
      player("wr", "WR"),
      player("te", "TE"),
      player("bench-wr", "WR"),
      player("bench-rb", "RB"),
    ]),
    values([
      ["qb", 100],
      ["rb", 90],
      ["wr", 80],
      ["te", 70],
      ["bench-wr", 60],
      ["bench-rb", 1],
    ]),
  );

  assert.equal(result.status, "READY");
  assert.equal(result.startingValue, 400);
  assert.equal(result.benchValue, 1);
  assert.deepEqual(
    result.starters.map((starter) => [starter.slotName, starter.canonicalPlayerId]),
    [
      ["QB", "qb"],
      ["RB", "rb"],
      ["WR", "wr"],
      ["TE", "te"],
      ["FLEX", "bench-wr"],
    ],
  );
  assert.deepEqual(result.benchPlayerIds, ["bench-rb"]);
});

test("supports 2QB plus superflex and multiple flex slots", () => {
  const twoQb = optimizeStartingLineup(
    settings(["QB", "QB", "SUPER_FLEX", "RB", "WR", "BN"]),
    roster([
      player("qb-a", "QB"),
      player("qb-b", "QB"),
      player("qb-c", "QB"),
      player("rb", "RB"),
      player("wr", "WR"),
    ]),
    values([
      ["qb-a", 10],
      ["qb-b", 20],
      ["qb-c", 30],
      ["rb", 5],
      ["wr", 4],
    ]),
  );
  assert.equal(twoQb.status, "READY");
  assert.equal(twoQb.startingValue, 69);
  assert.deepEqual(
    twoQb.starters.map((starter) => starter.canonicalPlayerId),
    ["qb-c", "qb-b", "qb-a", "rb", "wr"],
  );

  const multipleFlex = optimizeStartingLineup(
    settings(["RB", "WR", "FLEX", "FLEX", "BN"]),
    roster([
      player("rb-a", "RB"),
      player("rb-b", "RB"),
      player("wr-a", "WR"),
      player("wr-b", "WR"),
      player("te", "TE"),
    ]),
    values([
      ["rb-a", 50],
      ["rb-b", 40],
      ["wr-a", 30],
      ["wr-b", 20],
      ["te", 10],
    ]),
  );
  assert.equal(multipleFlex.status, "READY");
  assert.equal(multipleFlex.startingValue, 140);
  assert.deepEqual(multipleFlex.benchPlayerIds, ["te"]);
});

test("uses externally supplied TE-premium values without adjusting them", () => {
  const result = optimizeStartingLineup(
    settings(["TE"]),
    roster([player("premium-te", "TE")]),
    values([["premium-te", 123.456789]]),
  );
  assert.equal(result.status, "READY");
  assert.equal(result.startingValue, 123.456789);
  assert.equal(result.starters[0]?.marketValue, 123.456789);
});

test("completes the 1453 * 1.149 TE plus 4510 RB two-FLEX regression unchanged", () => {
  const adjusted = 1453 * 1.149;
  const rows = [player("te", "TE"), player("rb", "RB")];
  for (const teValue of [1453, adjusted]) {
    const market = values([["te", teValue], ["rb", 4510]]);
    const result = optimizeStartingLineup(settings(["FLEX", "FLEX"]), roster(rows), market);
    assert.equal(result.status, "READY");
    assert.equal(result.startingValue, 4510 + teValue);
    assert.equal(result.benchValue, 0);
    assert.equal(result.starters.find((starter) => starter.canonicalPlayerId === "te")?.marketValue, teValue);
    assert.deepEqual(
      optimizeStartingLineup(settings(["FLEX", "FLEX"]), roster([...rows].reverse()), market),
      result,
    );
  }
});

test("optimizer invariant failures return NOT_READY with null scores, never infeasible or zero fallback", () => {
  // Inject the same typed failure at the public boundary without adding a
  // production test hook. The flow helper tests exercise actual invalid paths.
  const market = new Map([["rb", 1]]);
  market.get = () => { throw new OptimizerFlowError("cyclic augmenting path"); };
  const result = optimizeStartingLineup(settings(["RB"]), roster([player("rb", "RB")]), market);
  assert.equal(result.status, "NOT_READY");
  assert.equal(result.startingValue, null);
  assert.equal(result.benchValue, null);
  assert.deepEqual(result.starters, []);
  assert.match(result.reasons.join(" "), /cyclic augmenting path/);
});

test("fractional multiposition assignments match an exhaustive exact reference deterministically", () => {
  const eligibility = [["RB"], ["WR"], ["TE"], ["RB", "WR"], ["WR", "TE"]];
  const slotPositions = [["RB"], ["WR"], ["RB", "WR", "TE"], ["RB", "WR", "TE"]];
  let seed = 0x5eed;
  for (let iteration = 0; iteration < 64; iteration += 1) {
    // Exact decimal thousandths allow an independent integer exhaustive oracle.
    const units = eligibility.map(() => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return 1 + seed % 100000;
    });
    const search = (slot: number, used: Set<number>): number => {
      if (slot === slotPositions.length) return 0;
      let best = -Infinity;
      eligibility.forEach((positions, index) => {
        if (used.has(index) || !positions.some((position) => slotPositions[slot].includes(position))) return;
        used.add(index);
        best = Math.max(best, units[index] + search(slot + 1, used));
        used.delete(index);
      });
      return best;
    };
    const rows = eligibility.map((positions, index) =>
      player(`p${index}`, positions[0], "BENCH", { eligiblePositions: positions }),
    );
    const market = values(units.map((value, index) => [`p${index}`, value / 1000]));
    const setup = settings(["RB", "WR", "FLEX", "FLEX"]);
    const result = optimizeStartingLineup(setup, roster(rows), market);
    assert.equal(result.status, "READY", `case ${iteration}`);
    assert.equal(
      result.starters.reduce((sum, starter) => sum + units[Number(starter.canonicalPlayerId.slice(1))], 0),
      search(0, new Set()),
      `case ${iteration}`,
    );
    for (const starter of result.starters) assert.equal(starter.marketValue, market.get(starter.canonicalPlayerId));
    assert.deepEqual(optimizeStartingLineup(setup, roster([...rows].reverse()), market), result);
  }
});

test("uses normalized counts only when raw positions are unavailable", () => {
  const result = optimizeStartingLineup(
    settings(null, { qbSlots: 1, rbSlots: 1, flexSlots: 1 }),
    roster([
      player("qb", "QB"),
      player("rb", "RB"),
      player("wr", "WR"),
    ]),
    values([
      ["qb", 30],
      ["rb", 20],
      ["wr", 40],
    ]),
  );
  assert.equal(result.status, "READY");
  assert.equal(result.startingValue, 90);
  assert.deepEqual(
    result.starters.map((starter) => starter.slotName),
    ["QB", "RB", "FLEX"],
  );
});

test("fails closed for ambiguous normalized superflex settings", () => {
  const ambiguousSettings = {
    ...settings(null, { qbSlots: 1 }),
    superflex: true,
  };
  const ambiguous = optimizeStartingLineup(
    ambiguousSettings,
    roster([player("qb-a", "QB"), player("qb-b", "QB")]),
    values([
      ["qb-a", 10],
      ["qb-b", 9],
    ]),
  );
  assert.equal(ambiguous.status, "NOT_READY");
  assert.ok(
    ambiguous.reasons.some((reason) => reason.includes("persisted slot count")),
  );

  const explicitSettings = {
    ...ambiguousSettings,
    values: { superflexSlots: 1 },
  };
  const explicit = optimizeStartingLineup(
    explicitSettings,
    roster([player("qb-a", "QB"), player("qb-b", "QB")]),
    values([
      ["qb-a", 10],
      ["qb-b", 9],
    ]),
  );
  assert.equal(explicit.status, "READY");
  assert.equal(explicit.startingValue, 19);
});

test("rejects an empty starting configuration unless explicitly documented", () => {
  const malformed = optimizeStartingLineup(
    settings([]),
    roster([player("bench", "RB")]),
    values([["bench", 5]]),
  );
  assert.equal(malformed.status, "NOT_READY");
  assert.equal(malformed.startingValue, null);

  const documented = settings([]);
  documented.values = {
    rosterPositions: [],
    noStartingLineup: true,
  };
  const legitimate = optimizeStartingLineup(
    documented,
    roster([player("bench", "RB")]),
    values([["bench", 5]]),
  );
  assert.equal(legitimate.status, "READY");
  assert.equal(legitimate.startingValue, 0);
  assert.equal(legitimate.benchValue, 5);
});

test("globally optimizes a multiposition player instead of filling mandatory slots greedily", () => {
  const result = optimizeStartingLineup(
    settings(["RB", "FLEX"]),
    roster([
      player("dual", "RB", "BENCH", { eligiblePositions: ["RB", "WR"] }),
      player("rb", "RB"),
      player("wr", "WR"),
    ]),
    values([
      ["dual", 100],
      ["rb", 99],
      ["wr", 98],
    ]),
  );
  assert.equal(result.status, "READY");
  assert.equal(result.startingValue, 199);
  assert.deepEqual(
    result.starters.map((starter) => starter.canonicalPlayerId),
    ["dual", "rb"],
  );
  assert.deepEqual(result.benchPlayerIds, ["wr"]);
});

test("does not round near-equal market values while optimizing", () => {
  const higher = 1 + 1e-15;
  const result = optimizeStartingLineup(
    settings(["QB"]),
    roster([player("a", "QB"), player("b", "QB")]),
    values([
      ["a", 1],
      ["b", higher],
    ]),
  );
  assert.equal(result.status, "READY");
  assert.equal(result.startingValue, higher);
  assert.equal(result.starters[0]?.canonicalPlayerId, "b");
});

test("matches a brute-force reference on generated small integer rosters", () => {
  const slots = [
    { name: "RB", positions: new Set(["RB"]) },
    { name: "WR", positions: new Set(["WR"]) },
    { name: "FLEX", positions: new Set(["RB", "WR", "TE"]) },
  ];
  let seed = 0x5eed;
  const nextRandom = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed;
  };

  for (let iteration = 0; iteration < 24; iteration += 1) {
    const generated = [
      { id: "p0", positions: ["RB"] },
      { id: "p1", positions: ["WR"] },
      { id: "p2", positions: ["TE"] },
      { id: "p3", positions: ["RB", "WR"] },
      { id: "p4", positions: ["WR", "TE"] },
    ].map((candidate, index) => ({
      ...candidate,
      value: 1 + (nextRandom() % 100),
      // Give each generated player a different row but retain explicit
      // provider eligibility, including true multiposition players.
      row: player(candidate.id, candidate.positions[0] ?? null, "BENCH", {
        eligiblePositions: candidate.positions,
        id: `${candidate.id}-${iteration}`,
      }),
      index,
    }));

    const search = (slotIndex: number, used: Set<string>): number => {
      if (slotIndex === slots.length) return 0;
      let best = Number.NEGATIVE_INFINITY;
      for (const candidate of generated) {
        if (used.has(candidate.id)) continue;
        if (
          !slots[slotIndex]?.positions ||
          !candidate.positions.some((position) =>
            slots[slotIndex]?.positions.has(position),
          )
        ) {
          continue;
        }
        used.add(candidate.id);
        best = Math.max(
          best,
          candidate.value + search(slotIndex + 1, used),
        );
        used.delete(candidate.id);
      }
      return best;
    };
    const expected = search(0, new Set());
    const market = values(
      generated.map((candidate): [string, number] => [candidate.id, candidate.value]),
    );
    const result = optimizeStartingLineup(
      settings(["RB", "WR", "FLEX"]),
      roster(generated.map((candidate) => candidate.row)),
      market,
    );
    assert.equal(result.status, "READY", `generated case ${iteration}`);
    assert.equal(result.startingValue, expected, `generated case ${iteration}`);
  }
});

test("handles positive, explicit-zero, and absent values while rejecting invalid values", () => {
  const zero = optimizeStartingLineup(
    settings(["RB"]),
    roster([player("zero", "RB")]),
    values([["zero", 0]]),
  );
  assert.equal(zero.status, "READY");
  assert.equal(zero.startingValue, 0);

  const absent = optimizeStartingLineup(
    settings(["RB", "FLEX"]),
    roster([
      player("absent-starter", "RB"),
      player("absent-bench", "WR"),
    ]),
    new Map(),
  );
  assert.equal(absent.status, "READY");
  assert.equal(absent.startingValue, 0);
  assert.equal(absent.benchValue, 0);
  assert.deepEqual(absent.missingPlayerIds, []);

  const explicitNull = optimizeStartingLineup(
    settings(["RB"]),
    roster([player("explicit-null", "RB")]),
    new Map([["explicit-null", null]]) as unknown as ReadonlyMap<string, number>,
  );
  assert.equal(explicitNull.status, "READY");
  assert.equal(explicitNull.startingValue, 0);
  assert.deepEqual(explicitNull.missingPlayerIds, []);

  const invalid = optimizeStartingLineup(
    settings(["RB"]),
    roster([player("negative", "RB")]),
    values([["negative", -1]]),
  );
  assert.equal(invalid.status, "NOT_READY");
  assert.ok(invalid.reasons.some((reason) => reason.includes("Invalid market value")));

  const malformed = optimizeStartingLineup(
    settings(["RB"]),
    roster([player("malformed", "RB")]),
    new Map([["malformed", "not-a-number"]]) as unknown as ReadonlyMap<string, number>,
  );
  assert.equal(malformed.status, "NOT_READY");
  assert.ok(malformed.reasons.some((reason) => reason.includes("Invalid market value")));

  const unavailable = optimizeStartingLineup(
    settings(["RB"]),
    roster([player("unavailable", "RB")]),
    undefined,
  );
  assert.equal(unavailable.status, "NOT_READY");
  assert.deepEqual(unavailable.missingPlayerIds, ["unavailable"]);
});

test("requires an active K/DEF player when its configured slot is mandatory", () => {
  const result = optimizeStartingLineup(
    settings(["RB", "DEF"]),
    roster([player("rb", "RB")]),
    values([["rb", 10]]),
  );

  assert.equal(result.status, "PARTIAL");
  assert.ok(result.reasons.some((reason) => reason.includes('roster slot "DEF"')));
});

test("keeps legal K/DEF starters outside valuation while preserving lineup eligibility", () => {
  const result = optimizeStartingLineup(
    settings(["RB", "PK", "D/ST", "FLEX", "BN"]),
    roster([
      player("rb", "RB"),
      player("wr", "WR"),
      player("kicker", "PK"),
      player("defense", "D/ST"),
    ]),
    values([
      ["rb", 10],
      ["wr", 20],
      // Positive provider values are intentionally ignored for K/DEF.
      ["kicker", 999],
      ["defense", 999],
    ]),
  );

  assert.equal(result.status, "READY");
  assert.equal(result.startingValue, 30);
  assert.equal(result.benchValue, 0);
  assert.deepEqual(
    result.starters.map((starter) => [
      starter.slotName,
      starter.canonicalPlayerId,
      starter.marketValue,
    ]),
    [
      ["RB", "rb", 10],
      ["PK", "kicker", null],
      ["D/ST", "defense", null],
      ["FLEX", "wr", 20],
    ],
  );
  assert.deepEqual(result.excludedPlayerIds, ["defense", "kicker"]);
  assert.deepEqual(result.benchPlayerIds, []);
});

test("does not require values for active K/DEF bench players and excludes them from bench valuation", () => {
  const result = optimizeStartingLineup(
    settings(["K"]),
    roster([
      player("kicker", "PK", "BENCH"),
      player("kicker-bench", "K", "BENCH"),
    ]),
    new Map(),
  );

  assert.equal(result.status, "READY");
  assert.equal(result.startingValue, 0);
  assert.equal(result.benchValue, 0);
  assert.equal(result.starters[0]?.marketValue, null);
  assert.deepEqual(result.excludedPlayerIds, ["kicker", "kicker-bench"]);
  assert.deepEqual(result.benchPlayerIds, []);
});

test("treats absent market value as zero for mixed K/DEF and skill eligibility", () => {
  const result = optimizeStartingLineup(
    settings(["RB"]),
    roster([
      player("mixed", "DEF", "BENCH", { eligiblePositions: ["DEF", "RB"] }),
    ]),
    new Map(),
  );

  assert.equal(result.status, "READY");
  assert.equal(result.startingValue, 0);
  assert.deepEqual(result.missingPlayerIds, []);
  assert.deepEqual(result.excludedPlayerIds, []);
});

test("prevents duplicates and fails conflicting duplicate records", () => {
  const exactDuplicate = optimizeStartingLineup(
    settings(["RB"]),
    roster([player("same", "RB"), player("same", "RB")]),
    values([["same", 12]]),
  );
  assert.equal(exactDuplicate.status, "READY");
  assert.deepEqual(exactDuplicate.starters.map((starter) => starter.canonicalPlayerId), ["same"]);
  assert.deepEqual(exactDuplicate.benchPlayerIds, []);

  const conflicting = optimizeStartingLineup(
    settings(["RB"]),
    roster([player("same", "RB"), player("same", "WR")]),
    values([["same", 12]]),
  );
  assert.equal(conflicting.status, "NOT_READY");
  assert.ok(conflicting.reasons.some((reason) => reason.includes("Conflicting duplicate")));
});

test("excludes IR and taxi players without requiring their values", () => {
  const result = optimizeStartingLineup(
    settings(["RB"]),
    roster([
      player("active", "RB"),
      player("ir", null, "IR"),
      player("taxi", null, "TAXI"),
    ]),
    values([["active", 25]]),
  );
  assert.equal(result.status, "READY");
  assert.equal(result.startingValue, 25);
  assert.equal(result.benchValue, 0);
  assert.deepEqual(result.excludedPlayerIds, ["ir", "taxi"]);
});

test("ignores unresolved inactive assets but still blocks unresolved active players", () => {
  const unresolvedInactive = optimizeStartingLineup(
    settings(["RB"]),
    roster([
      player("active", "RB"),
      player("ir-row", null, "IR", {
        canonicalPlayerId: null,
        providerPlayerId: "sleeper:ir-player",
      }),
      player("taxi-row", null, "TAXI", {
        canonicalPlayerId: null,
        providerPlayerId: "taxi-player",
      }),
    ]),
    values([["active", 25]]),
  );
  assert.equal(unresolvedInactive.status, "READY");
  assert.equal(unresolvedInactive.startingValue, 25);
  assert.equal(unresolvedInactive.benchValue, 0);
  assert.deepEqual(unresolvedInactive.excludedPlayerIds, [
    "provider:taxi-player",
    "sleeper:ir-player",
  ]);

  const unresolvedActive = optimizeStartingLineup(
    settings(["RB"]),
    roster([
      player("unresolved-row", "RB", "BENCH", {
        canonicalPlayerId: null,
        providerPlayerId: "sleeper:active-player",
      }),
    ]),
    new Map(),
  );
  assert.equal(unresolvedActive.status, "NOT_READY");
  assert.ok(
    unresolvedActive.reasons.some((reason) =>
      reason.includes("active player without a canonical player ID"),
    ),
  );

  const conflictingActiveInactive = optimizeStartingLineup(
    settings(["RB"]),
    roster([
      player("same", "RB", "BENCH"),
      player("same", null, "IR"),
    ]),
    values([["same", 25]]),
  );
  assert.equal(conflictingActiveInactive.status, "NOT_READY");
  assert.ok(
    conflictingActiveInactive.reasons.some((reason) =>
      reason.includes("Conflicting duplicate canonical player"),
    ),
  );
});

test("is stable when roster input is reordered and tie IDs are sorted", () => {
  const setup = settings(["FLEX", "FLEX"]);
  const players = [
    player("zeta", "WR"),
    player("alpha", "WR"),
    player("middle", "RB"),
  ];
  const market = values([
    ["zeta", 10],
    ["alpha", 10],
    ["middle", 10],
  ]);
  const first = optimizeStartingLineup(setup, roster(players), market);
  const second = optimizeStartingLineup(setup, roster([...players].reverse()), market);
  assert.deepEqual(second, first);
  assert.deepEqual(
    first.starters.map((starter) => starter.canonicalPlayerId),
    ["alpha", "middle"],
  );
  assert.deepEqual(first.benchPlayerIds, ["zeta"]);
});

test("fails honestly for unknown slots, positions, and statuses", () => {
  const unknownSlot = optimizeStartingLineup(
    settings(["RB", "MYSTERY"]),
    roster([player("rb", "RB")]),
    values([["rb", 10]]),
  );
  assert.equal(unknownSlot.status, "NOT_READY");
  assert.ok(unknownSlot.reasons.some((reason) => reason.includes("Unknown roster slot")));

  const unknownPosition = optimizeStartingLineup(
    settings(["RB"]),
    roster([player("unknown", "MYSTERY")]),
    values([["unknown", 10]]),
  );
  assert.equal(unknownPosition.status, "NOT_READY");
  assert.ok(
    unknownPosition.reasons.some((reason) => reason.includes("Unknown eligible position")),
  );

  const unknownStatus = optimizeStartingLineup(
    settings(["RB"]),
    roster([player("unknown", "RB", "BENCH", { rosterStatus: "SOMETHING" })]),
    values([["unknown", 10]]),
  );
  assert.equal(unknownStatus.status, "NOT_READY");
  assert.ok(unknownStatus.reasons.some((reason) => reason.includes("Unknown roster status")));
});
