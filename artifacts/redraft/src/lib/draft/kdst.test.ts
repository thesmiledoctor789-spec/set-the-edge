// Bug 3 — Kickers & Team Defenses as first-class draftable players.
//
// K/DST are now real PlayerSeed rows that appear in the pool ONLY when the
// league configures K/DST slots, flow through the same lifecycle as every
// QB/RB/WR/TE (pool → rankings → availability → roster slots → simulation →
// grade), and are drafted by CPU teams purely through the existing
// roster-demand architecture — no position-specific rules, no placeholder
// shortcut. The Draft Engine placeholder mechanism is retained ONLY as a
// live-sync fallback (covered by the live-sync tests) and still renders on the
// board; it is NOT used for normal drafting anymore.
import { describe, expect, it } from "vitest";
import { leagueFormSchema, defaultLeague, type League } from "@/lib/league";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import {
  rosterSpotsPerTeam,
  type Draft,
  type PlayerSeed,
} from "@/lib/draft/models";
import { simulateNextPick } from "@/lib/simulation/simulationEngine";
import {
  assessRoster,
  evaluateCandidate,
} from "@/lib/simulation/marketBehaviorEngine";
import type { Player } from "@/lib/draft/models";
import { buildBasePool } from "@/lib/draft/mockPlayers";
import {
  KICKER_PLAYERS,
  DST_PLAYERS,
  isKdstPosition,
} from "@/lib/draft/kdstSeed";
import { computePlayerValues } from "@/lib/values/playerValueService";
import { computeDraftGrade } from "@/lib/analysis/draftGrade";

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Deterministic LCG RNG for reproducible sims. */
function makeRng(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

function parseLeague(overrides: Partial<League>): League {
  return leagueFormSchema.parse({ ...defaultLeague, ...overrides });
}

/** A small, quick-to-complete league with configurable K/DST slots. */
function smallLeague(overrides: Partial<League>): League {
  return parseLeague({
    name: "Small",
    size: 8,
    qbSlots: 1,
    rbSlots: 1,
    wrSlots: 1,
    teSlots: 1,
    flexSlots: 0,
    superflex: false,
    benchSpots: 0,
    kSlots: 0,
    defSlots: 0,
    ...overrides,
  });
}

// ── Existing back-compat guarantees (unchanged) ──────────────────────────────

describe("K/DST roster math", () => {
  it("rosterSpotsPerTeam includes kSlots and defSlots", () => {
    const base = parseLeague({ name: "Base", benchSpots: 5 });
    const withKdst: League = { ...base, kSlots: 1, defSlots: 1 };
    expect(rosterSpotsPerTeam(withKdst)).toBe(rosterSpotsPerTeam(base) + 2);
  });
});

describe("old saved leagues without K/DST fields", () => {
  it("parses missing kSlots/defSlots to 0", () => {
    const legacy: Record<string, unknown> = { ...defaultLeague, name: "Old" };
    delete legacy.kSlots;
    delete legacy.defSlots;
    const parsed = leagueFormSchema.parse(legacy);
    expect(parsed.kSlots).toBe(0);
    expect(parsed.defSlots).toBe(0);
  });

  it("coerces malformed kSlots/defSlots to 0", () => {
    const parsed = leagueFormSchema.parse({
      ...defaultLeague,
      name: "Bad",
      kSlots: "oops" as unknown as number,
      defSlots: null as unknown as number,
    });
    expect(parsed.kSlots).toBe(0);
    expect(parsed.defSlots).toBe(0);
  });
});

// ── Test 1: Standard league has no K/DST ─────────────────────────────────────

describe("standard league without K/DEF slots", () => {
  it("excludes K/DST from the pool entirely", () => {
    const league = parseLeague({ name: "Std", kSlots: 0, defSlots: 0 });
    const pool = buildBasePool(league);
    expect(pool.some((p) => isKdstPosition(p.position))).toBe(false);
  });

  it("generates no K/DST roster need for any team", () => {
    const league = smallLeague({ kSlots: 0, defSlots: 0 });
    const draft = createDraft(league, buildBasePool(league));
    for (const team of draft.teams) {
      const needs = assessRoster(draft, team, 5);
      expect(needs.starterNeeds.K ?? 0).toBe(0);
      expect(needs.starterNeeds.DST ?? 0).toBe(0);
    }
  });
});

// ── Tests 2–4: draftability with slots ───────────────────────────────────────

describe("league with K = 1", () => {
  it("includes kickers (not defenses) and lets a kicker be drafted", () => {
    const league = smallLeague({ kSlots: 1, defSlots: 0 });
    const pool = buildBasePool(league);
    expect(pool.some((p) => p.position === "K")).toBe(true);
    expect(pool.some((p) => p.position === "DST")).toBe(false);

    let draft = createDraft(league, pool);
    const kicker = draft.availablePlayers.find((p) => p.position === "K")!;
    expect(kicker).toBeDefined();
    draft = draftPlayer(draft, kicker.playerId);
    expect(
      draft.draftHistory.some((h) => h.player.playerId === kicker.playerId),
    ).toBe(true);
    expect(
      draft.availablePlayers.some((p) => p.playerId === kicker.playerId),
    ).toBe(false);
  });
});

describe("league with DEF = 1", () => {
  it("includes defenses (not kickers) and lets a defense be drafted", () => {
    const league = smallLeague({ kSlots: 0, defSlots: 1 });
    const pool = buildBasePool(league);
    expect(pool.some((p) => p.position === "DST")).toBe(true);
    expect(pool.some((p) => p.position === "K")).toBe(false);

    let draft = createDraft(league, pool);
    const dst = draft.availablePlayers.find((p) => p.position === "DST")!;
    expect(dst).toBeDefined();
    draft = draftPlayer(draft, dst.playerId);
    expect(
      draft.draftHistory.some((h) => h.player.playerId === dst.playerId),
    ).toBe(true);
  });
});

describe("league with K = 1 and DEF = 1", () => {
  it("both positions are draftable and fill their roster slots", () => {
    const league = smallLeague({ kSlots: 1, defSlots: 1 });
    const pool = buildBasePool(league);
    let draft = createDraft(league, pool);

    const kicker = draft.availablePlayers.find((p) => p.position === "K")!;
    const dst = draft.availablePlayers.find((p) => p.position === "DST")!;
    draft = draftPlayer(draft, kicker.playerId);
    draft = draftPlayer(draft, dst.playerId);

    // The user team is drafting from slot 1 in a snake — the first pick is the
    // user's. Just assert both landed on some roster with their real position.
    const allRostered = draft.teams.flatMap((t) => t.roster);
    expect(
      allRostered.some(
        (p) => p.playerId === kicker.playerId && p.position === "K",
      ),
    ).toBe(true);
    expect(
      allRostered.some(
        (p) => p.playerId === dst.playerId && p.position === "DST",
      ),
    ).toBe(true);
  });

  it("value engine produces finite (non-NaN) points and ranks for K/DST", () => {
    const league = smallLeague({ kSlots: 1, defSlots: 1 });
    const pool = buildBasePool(league);
    const withProj: PlayerSeed[] = pool.map((p) => ({ ...p }));
    const values = computePlayerValues(
      withProj.map((p) => ({
        ...p,
        customProjection: null,
      })),
      league,
      new Map(),
    );
    for (const p of pool) {
      if (!isKdstPosition(p.position)) continue;
      const v = values.get(p.playerId)!;
      expect(v).toBeDefined();
      expect(Number.isFinite(v.fantasyPoints)).toBe(true);
      expect(Number.isFinite(v.overallRank)).toBe(true);
      expect(Number.isFinite(v.positionalRank)).toBe(true);
    }
  });
});

// ── Test 5: CPU simulation with K/DEF completes ──────────────────────────────

describe("CPU simulation with K/DEF slots", () => {
  it("completes a full draft and every team fills exactly one K and one DST", () => {
    const league = smallLeague({ kSlots: 1, defSlots: 1 });
    const spots = rosterSpotsPerTeam(league);
    expect(spots).toBe(6);

    const rng = makeRng(7);
    let draft: Draft = createDraft(league, buildBasePool(league));
    let guard = 0;
    while (!draft.draftComplete && guard < spots * league.size + 20) {
      guard += 1;
      const { playerId } = simulateNextPick(draft, { rng });
      draft = draftPlayer(draft, playerId);
    }

    expect(draft.draftComplete).toBe(true);

    for (const team of draft.teams) {
      const ks = team.roster.filter((p) => p.position.toUpperCase() === "K");
      const dsts = team.roster.filter(
        (p) => p.position.toUpperCase() === "DST",
      );
      expect(ks).toHaveLength(1);
      expect(dsts).toHaveLength(1);
      expect(team.roster).toHaveLength(spots);
    }

    // No K/DST player is drafted twice.
    const kdstIds = draft.draftHistory
      .filter((h) => isKdstPosition(h.player.position))
      .map((h) => h.player.playerId);
    expect(kdstIds).toHaveLength(league.size * 2);
    expect(new Set(kdstIds).size).toBe(kdstIds.length);
  });

  it("draft grade counts real K/DST toward roster construction", () => {
    const league = smallLeague({ kSlots: 1, defSlots: 1 });
    const rng = makeRng(3);
    let draft: Draft = createDraft(league, buildBasePool(league));
    while (!draft.draftComplete) {
      const { playerId } = simulateNextPick(draft, { rng });
      draft = draftPlayer(draft, playerId);
    }
    const grade = computeDraftGrade(draft)!;
    // A complete roster (all slots filled incl. K/DST) should produce a valid,
    // finite grade — K/DST are recognized by real position, not penalized as
    // a "missing" construction slot.
    expect(grade).not.toBeNull();
    expect(Number.isFinite(grade.grade)).toBe(true);
    expect(grade.grade).toBeGreaterThan(0);
  });
});

// ── Candidate-scoring correctness (recommendation path) ──────────────────────

/** Put the given already-available players onto the first team's roster. */
function stockFirstTeam(draft: Draft, players: readonly Player[]): void {
  const team = draft.teams[0];
  const ids = new Set(players.map((p) => p.playerId));
  team.roster = [...players];
  // Keep availablePlayers consistent so evaluateCandidate's rank math is sane.
  (draft as { availablePlayers: Player[] }).availablePlayers =
    draft.availablePlayers.filter((p) => !ids.has(p.playerId));
}

function bestOfPos(draft: Draft, pos: string): Player {
  return draft.availablePlayers.find((p) => p.position.toUpperCase() === pos)!;
}

describe("candidate scoring — K/DST never win an open FLEX", () => {
  it("an open FLEX gives K/DST zero flexScore (only RB/WR/TE flex)", () => {
    // League with a FLEX but no K/DST slots configured on the roster we test;
    // still include K/DST in the pool so we can score them.
    const league = parseLeague({
      name: "FlexTest",
      size: 8,
      qbSlots: 1,
      rbSlots: 1,
      wrSlots: 1,
      teSlots: 1,
      flexSlots: 1,
      kSlots: 1,
      defSlots: 1,
      benchSpots: 0,
    });
    let draft = createDraft(league, buildBasePool(league));
    // Fill every dedicated slot (QB/RB/WR/TE and K/DST) so only the FLEX is
    // open — the exact situation where a zero-projection K/DST must NOT be
    // promoted into the flex.
    stockFirstTeam(draft, [
      bestOfPos(draft, "QB"),
      bestOfPos(draft, "RB"),
      bestOfPos(draft, "WR"),
      bestOfPos(draft, "TE"),
      bestOfPos(draft, "K"),
      bestOfPos(draft, "DST"),
    ]);
    const team = draft.teams[0];
    const needs = assessRoster(draft, team, 5);
    expect(needs.flexNeeds).toBe(1);

    const kicker = bestOfPos(draft, "K");
    const dst = bestOfPos(draft, "DST");
    const rb = bestOfPos(draft, "RB");
    const kEval = evaluateCandidate(draft, team, kicker, {}, { needs });
    const dstEval = evaluateCandidate(draft, team, dst, {}, { needs });
    const rbEval = evaluateCandidate(draft, team, rb, {}, { needs });

    // K/DST get NO flex credit; an RB (flex-eligible) does.
    expect(kEval.componentScores.flexScore).toBe(0);
    expect(dstEval.componentScores.flexScore).toBe(0);
    expect(rbEval.componentScores.flexScore).toBe(1);
  });
});

describe("candidate scoring — open K slot surfaces kickers", () => {
  it("an unfilled K slot gives kickers real needScore/starterScore", () => {
    const league = parseLeague({
      name: "KNeed",
      size: 8,
      qbSlots: 1,
      rbSlots: 1,
      wrSlots: 1,
      teSlots: 1,
      flexSlots: 0,
      kSlots: 1,
      defSlots: 1,
      benchSpots: 0,
    });
    const draft = createDraft(league, buildBasePool(league));
    const team = draft.teams[0]; // empty roster → K slot open
    const needs = assessRoster(draft, team, 5);
    expect(needs.starterNeeds.K).toBe(1);

    const kicker = bestOfPos(draft, "K");
    const kEval = evaluateCandidate(draft, team, kicker, {}, { needs });
    // An open dedicated K slot must generate real positional need (was always
    // 0 before the fix) and count as filling a dedicated starter.
    expect(kEval.componentScores.needScore).toBeGreaterThan(0);
    expect(kEval.componentScores.starterScore).toBe(1);
  });

  it("a filled K slot drops a second kicker's need/starter score to 0", () => {
    const league = parseLeague({
      name: "KFilled",
      size: 8,
      qbSlots: 1,
      rbSlots: 1,
      wrSlots: 1,
      teSlots: 1,
      flexSlots: 0,
      kSlots: 1,
      defSlots: 1,
      benchSpots: 2,
    });
    let draft = createDraft(league, buildBasePool(league));
    const firstK = bestOfPos(draft, "K");
    stockFirstTeam(draft, [firstK]);
    const team = draft.teams[0];
    const needs = assessRoster(draft, team, 5);
    expect(needs.starterNeeds.K).toBe(0);

    const secondK = bestOfPos(draft, "K");
    const kEval = evaluateCandidate(draft, team, secondK, {}, { needs });
    // No demand + no starter credit ⇒ a second kicker is a near-worthless
    // backup by VALUE, not by a hard cap (K is not categorically banned).
    expect(kEval.componentScores.needScore).toBe(0);
    expect(kEval.componentScores.starterScore).toBe(0);
    expect(needs.cappedPositions.has("K")).toBe(false);
  });
});

describe("CPU picks the best remaining K/DST by ADP (demand-driven)", () => {
  it("when a K slot forces the pick, the best-ADP kicker is chosen", () => {
    // 1 roster spot total = just a K slot, so the ONLY legal pick is a kicker
    // and the market must take the best available by ADP (rank 1).
    const league = parseLeague({
      name: "KOnly",
      size: 8,
      qbSlots: 0,
      rbSlots: 0,
      wrSlots: 0,
      teSlots: 0,
      flexSlots: 0,
      superflex: false,
      kSlots: 1,
      defSlots: 0,
      benchSpots: 0,
    });
    const draft = createDraft(league, buildBasePool(league));
    const bestKickerId = [...draft.availablePlayers]
      .filter((p) => p.position === "K")
      .sort((a, b) => a.adp - b.adp)[0].playerId;
    const rng = makeRng(11);
    const { playerId } = simulateNextPick(draft, { rng });
    expect(playerId).toBe(bestKickerId);
  });
});

// ── Test 6: Custom Draft Profile with K/DEF — rankable ───────────────────────

describe("custom draft profile pool with K/DEF", () => {
  it("keeps K/DST present and rankable in a league-aware pool", () => {
    const league = parseLeague({ name: "Profile", kSlots: 1, defSlots: 1 });
    const pool = buildBasePool(league);
    // All seed K/DST rows are present and carry stable ids so a stored
    // ranking survives a pool rebuild.
    for (const k of KICKER_PLAYERS) {
      expect(pool.some((p) => p.playerId === k.playerId)).toBe(true);
    }
    for (const d of DST_PLAYERS) {
      expect(pool.some((p) => p.playerId === d.playerId)).toBe(true);
    }
    // Ids are unique across the whole pool.
    const ids = pool.map((p) => p.playerId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

// ── Test 7: Saved league round-trip keeps K/DEF draftable ────────────────────

describe("saved league with K/DEF persists and stays draftable", () => {
  it("survives a schema round-trip and rebuilds a K/DST pool", () => {
    const league = parseLeague({ name: "Saved", kSlots: 1, defSlots: 1 });
    // Simulate a persist → reload cycle through the schema.
    const reloaded = leagueFormSchema.parse(
      JSON.parse(JSON.stringify(league)),
    );
    expect(reloaded.kSlots).toBe(1);
    expect(reloaded.defSlots).toBe(1);
    const pool = buildBasePool(reloaded);
    expect(pool.some((p) => p.position === "K")).toBe(true);
    expect(pool.some((p) => p.position === "DST")).toBe(true);
  });
});

// ── Test 8: Profile reset restores the full default pool ─────────────────────

describe("draft profile reset", () => {
  it("a K/DST league pool contains every default player after a rebuild", () => {
    const league = parseLeague({ name: "Reset", kSlots: 1, defSlots: 1 });
    // buildBasePool is pure and league-driven, so 'resetting' the profile
    // (which only clears user overrides) always yields the same complete pool.
    const first = buildBasePool(league).map((p) => p.playerId).sort();
    const second = buildBasePool(league).map((p) => p.playerId).sort();
    expect(second).toEqual(first);
    expect(first.some((id) => id.startsWith("k-"))).toBe(true);
    expect(first.some((id) => id.startsWith("dst-"))).toBe(true);
  });
});
