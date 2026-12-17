import test from "node:test";
import assert from "node:assert/strict";
import { EvaluateLeagueTradeBody } from "@workspace/api-zod";
import { calculateTrade, configuredTradeWeights } from "../src/lib/tradeCalculator";

function fixture() {
  const values = new Map<string, number>();
  const player = (id: string, position: string, value: number) => {
    values.set(id, value);
    return {
      id, canonicalPlayerId: id, providerPlayerId: id,
      displayName: id, position, eligiblePositions: [position],
      rosterStatus: "BENCH", marketValueStatus: "VALUE",
    };
  };
  const a = [
    player("a-qb", "QB", 55), player("a-rb1", "RB", 100),
    player("a-rb2", "RB", 90), player("a-rb3", "RB", 85),
    player("a-wr1", "WR", 33), player("a-wr2", "WR", 31),
    player("a-te", "TE", 42),
  ];
  const b = [
    player("b-qb", "QB", 50), player("b-rb1", "RB", 22),
    player("b-rb2", "RB", 20), player("b-wr1", "WR", 92),
    player("b-wr2", "WR", 83), player("b-wr3", "WR", 78),
    player("b-te", "TE", 41),
  ];
  const rosters = [
    { teamId: "a", players: a, slots: [] },
    { teamId: "b", players: b, slots: [] },
  ];
  for (let t = 0; t < 8; t++) {
    const players = [];
    for (const position of ["QB", "RB", "WR", "TE"]) {
      for (let n = 0; n < 5; n++)
        players.push(player(`pool-${t}-${position}-${n}`, position, 45 - t * 2 - n));
    }
    rosters.push({ teamId: `pool-${t}`, players, slots: [] });
  }
  const settings = {
    teamCount: 10, qbSlots: 1, rbSlots: 2, wrSlots: 2, teSlots: 1,
    flexSlots: 1, superflex: false, benchSpots: 4,
    scoringFormat: "PPR", pprValue: 1,
    values: { rosterPositions: ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "BN", "BN", "BN", "BN"] },
  };
  const overview = {
    league: { id: "league", settings },
    teams: rosters.map(r => ({ id: r.teamId, name: r.teamId })),
    rosters,
  };
  return { overview: overview as unknown as Parameters<typeof calculateTrade>[0], values, player };
}

function evaluate(
  context: ReturnType<typeof fixture>,
  teamAGives: string[], teamBGives: string[],
) {
  return calculateTrade(context.overview, context.values,
    { teamAId: "a", teamBId: "b", teamAGives, teamBGives });
}

test("A: equal-ish assets reflect opposing RB/WR needs without changing raw values", () => {
  const context = fixture();
  context.values.set("a-rb3", 85);
  context.values.set("b-wr3", 85);
  const result = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.equal(result.teamA.raw, 0);
  assert.equal(result.teamB.raw, 0);
  assert.ok(result.teamA.starterDelta !== null && result.teamA.starterDelta > 0);
  assert.ok(result.teamB.starterDelta !== null && result.teamB.starterDelta > 0);
  assert.ok(result.teamA.rosterFit !== null && result.teamA.rosterFit > 0);
  assert.ok(result.teamB.rosterFit !== null && result.teamB.rosterFit > 0);
  assert.equal(result.weights.raw, 0.75);
  assert.equal(result.teamA.gets[0]?.name, "b-wr3");
  assert.match(result.teamA.explanations.join(" "), /enters a starting slot/);
});

test("B: massive raw deficit remains negative despite roster fit", () => {
  const context = fixture();
  context.values.set("a-rb3", 150);
  context.values.set("b-wr3", 45);
  const result = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.equal(result.teamA.raw, -105);
  assert.ok(result.teamA.overall !== null && result.teamA.overall < 0);
  assert.equal(result.teamA.impact, "Negative");
});

test("C: immediate starter changes lineup while a bench addition does not", () => {
  const context = fixture();
  const starter = evaluate(context, ["a-rb3"], ["b-wr1"]);
  const bench = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.ok(starter.teamA.starterDelta !== null);
  assert.ok(bench.teamA.starterDelta !== null);
  assert.ok(starter.teamA.starterDelta >= bench.teamA.starterDelta);
  assert.match(starter.teamA.explanations.join(" "), /b-wr1.*enters a starting slot/);
});

test("D: 2-for-1 consolidation counts empty starter replacement and both sent assets", () => {
  const context = fixture();
  const result = evaluate(context, ["a-wr1", "a-rb3"], ["b-wr1"]);
  assert.equal(result.teamA.gives.length, 2);
  assert.equal(result.teamB.gets.length, 2);
  assert.equal(result.teamA.raw, -26);
  assert.equal(result.teamB.raw, 26);
  assert.equal(result.teamA.valueSent, 118);
  assert.equal(result.teamA.valueReceived, 92);
  assert.equal(result.teamB.valueSent, 92);
  assert.equal(result.teamB.valueReceived, 118);
  assert.ok(result.teamA.starterDelta !== null);
  assert.ok(result.teamA.explanations.length >= 3);
  const settings = context.overview.league.settings as typeof context.overview.league.settings & {
    values: { rosterPositions: string[] }; benchSpots: number;
  };
  settings.values.rosterPositions = settings.values.rosterPositions.slice(0, 7);
  settings.benchSpots = 0;
  const constrained = evaluate(context, ["a-wr1", "a-rb3"], ["b-wr1"]);
  assert.match(constrained.teamB.explanations.join(" "), /cut to meet the 7-spot active roster limit/);
});

test("E: league superflex and positional scarcity change contextual starting impact", () => {
  const context = fixture();
  context.values.set("b-qb", 90);
  const normal = evaluate(context, ["a-rb3"], ["b-qb"]);
  const settings = (context.overview.league.settings as typeof context.overview.league.settings & { values: { rosterPositions: string[] }; superflex: boolean });
  settings.values.rosterPositions[6] = "SUPER_FLEX";
  settings.superflex = true;
  const superflex = evaluate(context, ["a-rb3"], ["b-qb"]);
  assert.equal(normal.teamA.raw, superflex.teamA.raw);
  assert.ok(normal.teamA.starterDelta !== null && superflex.teamA.starterDelta !== null);
  assert.notEqual(normal.teamA.starterDelta, superflex.teamA.starterDelta);
});

test("ownership, duplicated assets, missing valuation and unsupported settings fail safely", () => {
  assert.equal(EvaluateLeagueTradeBody.strict().safeParse({
    teamAId: "a", teamBId: "b", teamAGives: ["a-rb3"], teamBGives: ["b-wr1"], marketValue: 999,
  }).success, false);
  assert.equal(EvaluateLeagueTradeBody.strict().safeParse({
    teamAId: "a", teamBId: "b", teamAGives: [], teamBGives: ["b-wr1"],
  }).success, false);
  assert.deepEqual(configuredTradeWeights("0.8"), { raw: 0.8, fit: 0.2 });
  assert.throws(() => configuredTradeWeights("0.2"), /between 0.70 and 0.80/);
  const context = fixture();
  const input = { teamAId: "a", teamBId: "b", teamAGives: ["b-wr1"], teamBGives: ["b-wr2"] };
  assert.throws(() => calculateTrade(context.overview, context.values, input), /not uniquely owned/);
  assert.throws(() => calculateTrade(context.overview, context.values,
    { ...input, teamAGives: ["b-wr1"], teamBGives: ["b-wr1"] }), /only once/);
  assert.throws(() => calculateTrade(context.overview, context.values,
    { ...input, teamAId: "b" }), /different teams/);
  assert.throws(() => calculateTrade(context.overview, context.values,
    { ...input, teamAGives: [] }), /1–12/);
  const duplicated = context.overview.rosters[2]!.players as Array<Record<string, unknown>>;
  duplicated.push({ ...(context.overview.rosters[0]!.players[3] as Record<string, unknown>) });
  assert.throws(() => calculateTrade(context.overview, context.values,
    { ...input, teamAGives: ["a-rb3"] }), /not uniquely owned across league/);
  duplicated.pop();
  assert.throws(() => calculateTrade(context.overview, context.values,
    { ...input, teamAGives: ["a-rb3"] }, { raw: 0.2, fit: 0.8 }), /weights/);
  context.values.delete("a-rb3");
  const missing = evaluate(context, ["a-rb3"], ["b-wr1"]);
  assert.equal(missing.teamA.raw, null);
  assert.equal(missing.teamA.valueSent, null);
  assert.equal(missing.teamB.valueReceived, null);
  assert.equal(missing.teamA.valueReceived, 92);
  assert.equal(missing.teamA.overall, null);
  assert.ok(missing.warnings.some(w => w.includes("unavailable")));
  (context.overview.league.settings.values as { rosterPositions: string[] }).rosterPositions[0] = "UNKNOWN";
  context.values.set("a-rb3", 85);
  const unsupported = evaluate(context, ["a-rb3"], ["b-wr1"]);
  assert.equal(unsupported.teamA.rosterFit, null);
  assert.ok(unsupported.warnings.some(w => w.includes("Unknown roster slot")));
});

test("missing settings.values safely falls back to normalized starter and bench counts", () => {
  const context = fixture();
  const settings = context.overview.league.settings as Record<string, unknown>;
  settings.values = null;
  settings.kSlots = 0;
  settings.defSlots = 0;
  const result = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.ok(result.teamA.rosterFit !== null);
  assert.ok(result.warnings.some(w => w.includes("Roster capacity is unavailable")) === false);
});

test("raw dedicated slots normalize case and whitespace just like optimizer slots", () => {
  const context = fixture();
  const baseline = evaluate(context, ["a-rb3"], ["b-wr3"]);
  const settings = context.overview.league.settings as { values: { rosterPositions: string[] } };
  settings.values.rosterPositions = [" qb ", "rB", " rb ", " wr ", "wR", "te", " flex ", "bn", "bn", "bn", "bn"];
  const alternate = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.equal(alternate.teamA.rosterFit, baseline.teamA.rosterFit);
  assert.match(alternate.teamA.explanations.join(" "), /RB usable depth.*configured starting demand 2.33/);
});

test("fallback superflex uses persisted exact count, apportioned across all four eligible positions", () => {
  const context = fixture();
  const settings = context.overview.league.settings as Record<string, unknown>;
  settings.values = { superflexSlots: 1 };
  settings.superflex = true;
  settings.kSlots = 0;
  settings.defSlots = 0;
  const result = evaluate(context, ["a-rb3"], ["b-qb"]);
  assert.ok(result.teamA.rosterFit !== null);
  assert.match(result.teamA.explanations.join(" "), /QB usable depth.*configured starting demand 1.25/);
  assert.match(result.teamA.explanations.join(" "), /RB usable depth.*configured starting demand 2.58/);
});

test("K/DST bench occupants are legal capacity cuts without inventing market quotes", () => {
  const context = fixture();
  const settings = context.overview.league.settings as { values: { rosterPositions: string[] }; benchSpots: number };
  settings.values.rosterPositions = settings.values.rosterPositions.slice(0, 7).concat("BN");
  settings.benchSpots = 1;
  const kicker = context.player("b-k", "K", 0);
  context.values.delete("b-k");
  kicker.marketValueStatus = "EXCLUDED_POSITION";
  (context.overview.rosters[1]!.players as Array<typeof kicker>).push(kicker);
  const result = evaluate(context, ["a-wr1", "a-rb3"], ["b-wr1"]);
  assert.ok(result.teamB.rosterFit !== null);
  assert.match(result.teamB.explanations.join(" "), /b-k is the lowest-valued nonstarter cut/);
  assert.equal(result.teamB.gives[0]?.name, "b-wr1");
});

test("virtual lineup replacements do not inflate owned bench depth", () => {
  const context = fixture();
  const result = evaluate(context, ["a-rb3"], ["b-qb"]);
  assert.equal(result.teamA.benchDelta, 50);
  assert.match(result.teamA.explanations.join(" "), /QB usable depth/);
  assert.match(result.warnings.join(" "), /exact free-agent availability is not known/);
});

test("incomplete league cohort warns but observed adequate replacement pool can still supply fit", () => {
  const context = fixture();
  context.overview.rosters.pop();
  context.overview.teams.pop();
  const result = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.ok(result.teamA.rosterFit !== null);
  assert.match(result.warnings.join(" "), /observed roster positions only/);
});

test("duplicate nonselected active roster rows cannot silently alter lineup or bench capacity", () => {
  const context = fixture();
  const roster = context.overview.rosters[0]!.players as Array<Record<string, unknown>>;
  roster.push({ ...roster[5] });
  const result = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.equal(result.teamA.raw, -7);
  assert.equal(result.teamA.rosterFit, null);
  assert.match(result.warnings.join(" "), /duplicate active player rows/);
});

test("explanations identify actual FLEX displacement and strong versus critical positional depth", () => {
  const context = fixture();
  const roster = context.overview.rosters[0]!.players as Array<ReturnType<typeof context.player>>;
  roster.push(context.player("a-rb4", "RB", 83), context.player("a-rb5", "RB", 81));
  const result = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.match(result.teamA.explanations.join(" "), /a-rb3.*FLEX starter/);
  assert.match(result.teamA.explanations.join(" "), /RB usable depth.*strong depth/);
  assert.match(result.teamA.explanations.join(" "), /WR usable depth.*critically lacking usable depth/);
  assert.match(result.teamA.explanations.join(" "), /b-wr3.*enters a starting slot.*displacing/);
});

test("14-team shallow synchronized rosters use full compatible market for QB/TE replacement without double counting", () => {
  const context = fixture();
  const settings = context.overview.league.settings as {
    teamCount: number; qbSlots: number; rbSlots: number; wrSlots: number;
    teSlots: number; flexSlots: number; benchSpots: number;
    values: { rosterPositions: string[] };
  };
  settings.teamCount = 14;
  settings.wrSlots = 3;
  settings.benchSpots = 5;
  settings.values.rosterPositions = ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX",
    "BN", "BN", "BN", "BN", "BN"];
  for (const roster of context.overview.rosters.slice(2)) {
    const players = roster.players as Array<typeof context.overview.rosters[number]["players"][number]>;
    for (let i = players.length - 1; i >= 0; i--)
      if (!players[i]?.canonicalPlayerId?.endsWith("-0")) players.splice(i, 1);
  }
  // Observations alone contain fewer than the 21 QB / 21 TE required by
  // 14 teams. Market values with canonical metadata cover the actual quote pool.
  const marketPositions = new Map<string, string>();
  for (const roster of context.overview.rosters)
    for (const player of roster.players)
      if (player.canonicalPlayerId && player.position)
        marketPositions.set(player.canonicalPlayerId, player.position);
  for (let t = context.overview.rosters.length; t < 14; t++) {
    context.overview.teams.push({ id: `extra-${t}`, name: `extra-${t}` } as typeof context.overview.teams[number]);
    context.overview.rosters.push({ teamId: `extra-${t}`, players: [], slots: [] } as typeof context.overview.rosters[number]);
  }
  for (const pos of ["QB", "RB", "WR", "TE"]) {
    // Match the real snapshot's thin coverage: 22 QBs and 26 TEs.
    const count = pos === "QB" ? 12 : pos === "TE" ? 16 : 75;
    for (let n = 0; n < count; n++) {
      const id = `market-${pos}-${n}`;
      context.values.set(id, 30 - n * 0.1);
      marketPositions.set(id, pos);
    }
  }
  const input = { teamAId: "a", teamBId: "b", teamAGives: ["a-rb3"], teamBGives: ["b-wr3"] };
  const observed = calculateTrade(context.overview, context.values, input);
  assert.equal(observed.teamA.rosterFit, null);
  assert.match(observed.warnings.join(" "), /QB selected-format market pool is unavailable/);
  const result = calculateTrade(context.overview, context.values, input, undefined, marketPositions);
  assert.ok(result.teamA.rosterFit !== null);
  assert.ok(result.teamB.rosterFit !== null);
  assert.ok(result.teamA.overall !== null);
  assert.ok(result.teamA.explanations.some(reason => reason.includes("replacement value")));
  assert.match(result.warnings.join(" "), /exact free-agent availability is not known/);
  assert.ok(!result.warnings.some(w => w.includes("sufficient QB selected-format")));
  assert.equal(result.teamA.gives[0]?.value, context.values.get("a-rb3"));
  const qbOrdered = [...marketPositions].filter(([id, p]) => p === "QB" && context.values.has(id))
    .map(([id]) => context.values.get(id)!).sort((left, right) => right - left);
  const qbTrade = calculateTrade(context.overview, context.values,
    { ...input, teamBGives: ["b-qb"] }, undefined, marketPositions);
  assert.match(qbTrade.teamA.explanations.join(" "), new RegExp(`QB replacement value ${qbOrdered[20]}`));
  context.values.delete("a-qb");
  const missing = calculateTrade(context.overview, context.values, input, undefined, marketPositions);
  assert.equal(missing.teamA.rosterFit, null);
  assert.equal(missing.teamA.overall, null);
  assert.match(missing.warnings.join(" "), /selected rosters lack usable identities or selected-format values/);
});

test("missing identity names the affected roster player without preventing available raw trade values", () => {
  const context = fixture();
  const unresolved = context.overview.rosters[0]!.players[0]!;
  (unresolved as { canonicalPlayerId: string | null }).canonicalPlayerId = null;
  const result = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.equal(result.teamA.raw, -7);
  assert.equal(result.teamA.rosterFit, null);
  assert.equal(result.teamA.overall, null);
  assert.match(result.warnings.join(" "), /a-qb: identity unavailable - no canonical player association/);
  assert.equal(result.weights.raw, 0.75);
  assert.equal(result.weights.fit, 0.25);
});

test("known identity without a quote is a value gap, not an identity gap", () => {
  const context = fixture();
  context.values.delete("a-qb");
  const result = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.equal(result.teamA.raw, -7);
  assert.equal(result.teamA.rosterFit, null);
  assert.match(result.warnings.join(" "), /a-qb: value unavailable - canonical identity a-qb is known/);
  assert.doesNotMatch(result.warnings.join(" "), /a-qb: identity unavailable/);
  assert.equal(result.teamA.gives[0]?.value, 85);
});

test("persisted omitted formats are zero only for NON_FACTOR; invalid evidence never enters a trade", () => {
  const context = fixture();
  const omitted = context.overview.rosters[0]!.players.find(p => p.canonicalPlayerId === "a-rb3")!;
  omitted.marketValueStatus = "NON_FACTOR";
  context.values.delete("a-rb3");
  const input = { teamAId: "a", teamBId: "b", teamAGives: ["a-rb3"], teamBGives: ["b-wr3"] };
  const nonFactor = calculateTrade(context.overview, context.values, input);
  assert.equal(nonFactor.teamA.gives[0]?.value, 0);
  assert.equal(nonFactor.teamA.raw, 78);
  assert.equal(typeof nonFactor.teamA.rosterFit, "number");

  omitted.marketValueStatus = "INVALID";
  context.values.set("a-rb3", Number.NaN);
  const invalid = calculateTrade(context.overview, context.values, input);
  assert.equal(invalid.teamA.gives[0]?.value, null);
  assert.equal(invalid.teamA.raw, null);
  assert.equal(invalid.teamA.rosterFit, null);
  assert.equal(invalid.teamA.overall, null);
});

test("selected known identity with missing quote withholds raw, but retains available other side", () => {
  const context = fixture();
  context.values.delete("a-rb3");
  const result = evaluate(context, ["a-rb3"], ["b-wr3"]);
  assert.equal(result.teamA.raw, null);
  assert.equal(result.teamA.valueReceived, 78);
  assert.equal(result.teamA.valueSent, null);
  assert.match(result.warnings.join(" "), /a-rb3: selected trade asset has no selected-format market quote/);
});

test("absent compatible market snapshot is distinct from an individual player's missing quote", () => {
  const context = fixture();
  const result = calculateTrade(context.overview, undefined,
    { teamAId: "a", teamBId: "b", teamAGives: ["a-rb3"], teamBGives: ["b-wr3"] });
  assert.equal(result.teamA.raw, null);
  assert.equal(result.teamA.rosterFit, null);
  assert.match(result.warnings.join(" "), /market snapshot unavailable.*No independent numerical League Hub value source/);
  assert.match(result.warnings.join(" "), /a-rb3: market snapshot unavailable/);
  assert.doesNotMatch(result.warnings.join(" "), /a-rb3: value unavailable/);
});

test("complete players retain quoted raw and contextual fit with full market positions", () => {
  const context = fixture();
  const positions = new Map(context.overview.rosters.flatMap(r => r.players)
    .filter(p => p.canonicalPlayerId && p.position).map(p => [p.canonicalPlayerId!, p.position!] as const));
  const result = calculateTrade(context.overview, context.values,
    { teamAId: "a", teamBId: "b", teamAGives: ["a-rb3"], teamBGives: ["b-wr3"] },
    undefined, positions);
  assert.equal(result.teamA.raw, -7);
  assert.notEqual(result.teamA.rosterFit, null);
  assert.match(result.warnings.join(" "), /full compatible selected-format market/);
  assert.equal(result.teamA.gives[0]?.tier, null);
});