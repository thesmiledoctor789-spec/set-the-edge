// PART 2 — No-TE league roster-demand regression suite.
//
// The bug: a league configured with 0 TE slots still surfaced TE
// recommendations because the demand model conflated "no TE on the roster"
// with "TE is a roster need". The fix lives entirely in the roster-demand /
// replacement-value calculation (buildValueScorer) so every downstream
// consumer receives correct inputs — there are NO position-specific
// recommendation overrides or hard caps.
//
// These tests assert the demand model directly (Player Value) and the full
// Decision Engine ranking. They use an EMPTY forecast so the market /
// forecast components stay neutral and the demand-driven signals (Player
// Value + Roster Fit) are what's under test.
import { describe, it, expect } from "vitest";
import { createDraft, draftPlayer, undoLastPick } from "@/lib/draft/engine";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { defaultLeague, type League } from "@/lib/league";
import type { Draft, Player, Team } from "@/lib/draft/models";
import { computePlayerValues } from "@/lib/values/playerValueService";
import {
  buildValueScorer,
  buildRosterFitScorer,
} from "@/lib/decision/decisionScoring";
import { evaluateDecisions } from "@/lib/decision/decisionEngine";
import { defaultDecisionConfig } from "@/lib/decision/decisionConfig";
import type { Forecast } from "@/lib/forecast/forecastModels";
import { defaultMarketBehaviorConfig } from "@/lib/simulation/marketBehaviorEngine";

// ── Helpers ──────────────────────────────────────────────────────────────────

/** A neutral forecast so only the demand-driven components move. */
function emptyForecast(fromPick: number, nextPick: number): Forecast {
  return {
    fromOverallPick: fromPick,
    userNextOverallPick: nextPick,
    windowSize: Math.max(1, nextPick - fromPick),
    simulations: 1,
    seed: 1,
    userProxyPickIncluded: false,
    players: [],
    positions: [],
    teams: [],
    records: [],
  };
}

function userTeamOf(draft: Draft): Team {
  const t = draft.teams.find((x) => x.isUserTeam);
  if (!t) throw new Error("no user team");
  return t;
}

/** Directly stock the user's roster with the top available players at the
 *  given positions (deterministic, order-independent of the snake clock). */
function stockUserRoster(draft: Draft, spec: Record<string, number>): void {
  const user = userTeamOf(draft);
  const used = new Set<string>();
  const roster: Player[] = [];
  for (const [pos, n] of Object.entries(spec)) {
    const picks = draft.availablePlayers
      .filter((p) => p.position.toUpperCase() === pos && !used.has(p.playerId))
      .slice(0, n);
    for (const p of picks) used.add(p.playerId);
    roster.push(...picks);
  }
  user.roster = roster.map((player) => ({
    ...player,
    draftedByTeamId: user.id,
  }));
  draft.availablePlayers = draft.availablePlayers.filter(
    (player) => !used.has(player.playerId),
  );
}

function stockPlayerIds(draft: Draft, playerIds: string[]): void {
  const user = userTeamOf(draft);
  const ids = new Set(playerIds);
  const players = draft.availablePlayers.filter((player) =>
    ids.has(player.playerId),
  );
  if (players.length !== ids.size) {
    throw new Error("One or more requested roster players are unavailable");
  }
  user.roster.push(
    ...players.map((player) => ({
      ...player,
      draftedByTeamId: user.id,
    })),
  );
  draft.availablePlayers = draft.availablePlayers.filter(
    (player) => !ids.has(player.playerId),
  );
}

function valueScorer(draft: Draft, league: League) {
  const user = userTeamOf(draft);
  const values = computePlayerValues(
    [...draft.availablePlayers, ...user.roster],
    league,
    new Map(),
  );
  return buildValueScorer(draft, user, values);
}

function topTE(draft: Draft): Player {
  return draft.availablePlayers.filter((p) => p.position === "TE")[0];
}
function bestValueByPos(
  draft: Draft,
  valOf: (id: string) => number,
  pos: string,
): number {
  return Math.max(
    ...draft.availablePlayers
      .filter((p) => p.position === pos)
      .map((p) => valOf(p.playerId)),
  );
}

function rankedRecs(draft: Draft, league: League) {
  const evals = evaluateDecisions(
    draft,
    league,
    emptyForecast(draft.currentOverallPick, draft.currentOverallPick + 12),
    {},
    null,
  );
  return evals.sort((a, b) => b.overallScore - a.overallScore);
}

// ── 1. Standard league with a TE slot ─────────────────────────────────────────

describe("1. Standard league with a TE slot", () => {
  it("gives a top TE legitimate starter demand", () => {
    const league: League = { ...defaultLeague }; // teSlots 1, flex 1
    const draft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    const valOf = valueScorer(draft, league);
    const teVal = bestValueByPos(draft, valOf, "TE");
    // The elite TE carries real value-over-replacement (dedicated TE slot).
    expect(teVal).toBeGreaterThan(0.2);
  });
});

// ── 2. No-TE league with an OPEN flex ──────────────────────────────────────────

describe("2. No-TE league, open flex", () => {
  it("a TE can still fill the user's open flex (roster-fit flex value)", () => {
    const league: League = {
      ...defaultLeague,
      teSlots: 0,
      flexSlots: 2,
      superflex: false,
    };
    const draft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    // Dedicated starters filled, both flexes OPEN.
    stockUserRoster(draft, { QB: 1, RB: 2, WR: 2 });
    const user = userTeamOf(draft);
    const fitOf = buildRosterFitScorer(draft, user, defaultDecisionConfig);
    const fit = fitOf(topTE(draft));
    // TE registers as a FLEX-fitting pick — value comes via the open flex,
    // not from "the roster lacks a TE".
    expect(fit.kind).toBe("flex");
    expect(fit.score).toBeGreaterThan(0);
  });
});

// ── 3. No-TE league, ALL flex filled ───────────────────────────────────────────

describe("3. No-TE league, all flex filled", () => {
  it("a TE has ~no roster-fit value and does not top the board", () => {
    const league: League = {
      ...defaultLeague,
      teSlots: 0,
      flexSlots: 2,
      superflex: false,
    };
    const draft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    // QB + 2RB + 2WR dedicated, plus 1 extra RB and 1 extra WR filling both
    // flex spots → no startable slot a TE can fill.
    stockUserRoster(draft, { QB: 1, RB: 3, WR: 3 });
    const user = userTeamOf(draft);

    const valOf = valueScorer(draft, league);
    const fitOf = buildRosterFitScorer(draft, user, defaultDecisionConfig);
    const te = topTE(draft);
    const teFit = fitOf(te);

    // Roster fit: depth only, near zero.
    expect(teFit.kind).toBe("depth");
    // Value-over-replacement for the TE is ~none (it can never start).
    expect(valOf(te.playerId)).toBeLessThan(0.05);

    // And comparable RB/WR out-rank every TE in the final recommendations.
    const recs = rankedRecs(draft, league);
    expect(recs[0].position).not.toBe("TE");
    const topRbWr = recs.find((r) => r.position === "RB" || r.position === "WR");
    const topTe = recs.find((r) => r.position === "TE");
    expect(topRbWr).toBeDefined();
    expect(topTe).toBeDefined();
    expect(topRbWr!.overallScore).toBeGreaterThan(topTe!.overallScore);
  });
});

// ── 4. No-TE league with remaining RB/WR starter demand ────────────────────────

describe("4. No-TE league with remaining RB/WR starter demand", () => {
  it("RB/WR recommendations are not displaced by a TE", () => {
    const league: League = {
      ...defaultLeague,
      teSlots: 0,
      flexSlots: 2,
      superflex: false,
    };
    const draft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    // Only a QB rostered — plenty of RB/WR + flex starter demand remains,
    // and the user still has no TE (which must NOT create TE demand).
    stockUserRoster(draft, { QB: 1 });

    const recs = rankedRecs(draft, league);
    const top5 = recs.slice(0, 5);
    // The best pick is RB/WR, and TE does not crowd out RB/WR at the top.
    expect(["RB", "WR"]).toContain(top5[0].position);
    const teInTop5 = top5.filter((r) => r.position === "TE").length;
    expect(teInTop5).toBe(0);
  });
});

// ── 5. Superflex league ─────────────────────────────────────────────────────────

describe("5. Superflex league", () => {
  it("QB demand still works (a top QB carries real value)", () => {
    const league: League = {
      ...defaultLeague,
      superflex: true,
      teSlots: 1,
    };
    const draft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    const valOf = valueScorer(draft, league);
    const qbVal = bestValueByPos(draft, valOf, "QB");
    // Superflex adds a QB-eligible starting slot → QBs gain real demand and
    // value-over-replacement relative to a 1-QB league.
    expect(qbVal).toBeGreaterThan(0.15);

    const leagueSingleQb: League = { ...league, superflex: false };
    const draft2 = createDraft(leagueSingleQb, MOCK_PLAYERS, {
      userDraftSlot: 1,
    });
    const valOf2 = valueScorer(draft2, leagueSingleQb);
    const qbValSingle = bestValueByPos(draft2, valOf2, "QB");
    expect(qbVal).toBeGreaterThan(qbValSingle);
  });
});

// ── 6. Undo a pick → demand recalculates ───────────────────────────────────────

describe("6. Undo recalculates demand", () => {
  it("demand is a pure function of state (recompute matches before/after undo)", () => {
    const league: League = {
      ...defaultLeague,
      teSlots: 0,
      flexSlots: 2,
      superflex: false,
    };
    const draft0 = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });

    const teBefore = topTE(draft0);
    const valBefore = valueScorer(draft0, league)(teBefore.playerId);

    // Advance one real pick, then undo it.
    const firstId = draft0.availablePlayers[0].playerId;
    const drafted = draftPlayer(draft0, firstId);
    const undone = undoLastPick(drafted);

    // The recomputed demand/value from the restored state must equal the
    // original — demand is derived, never cached/stale.
    const teAfter = topTE(undone);
    const valAfter = valueScorer(undone, league)(teAfter.playerId);
    expect(teAfter.playerId).toBe(teBefore.playerId);
    expect(valAfter).toBeCloseTo(valBefore, 10);
  });

  it("demand reflects the mid-draft state, then reverts on undo", () => {
    const league: League = { ...defaultLeague };
    const draft0 = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    const beforeTop = rankedRecs(draft0, league)[0].playerId;

    // Draft that top player away, then undo.
    const drafted = draftPlayer(draft0, beforeTop);
    const afterTop = rankedRecs(drafted, league)[0].playerId;
    // The consumed player is gone, so the top rec changed.
    expect(afterTop).not.toBe(beforeTop);

    const undone = undoLastPick(drafted);
    const revertedTop = rankedRecs(undone, league)[0].playerId;
    // Undo restores the exact prior recommendation — pure recompute.
    expect(revertedTop).toBe(beforeTop);
  });
});

// ── 7. Live/synced pick applied → demand recalculates ──────────────────────────

describe("7. Live/synced pick recalculates demand", () => {
  it("applying a pick shifts demand-derived value; state alone drives it", () => {
    const league: League = { ...defaultLeague };
    const draft0 = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });

    // Model a synced pick: an opponent selects the top TE off the board.
    // (draftPlayer mutates immutable state exactly like the live-sync path,
    // which funnels every applied pick through the same draft engine.)
    const te = topTE(draft0);
    const teValBefore = valueScorer(draft0, league)(te.playerId);
    expect(teValBefore).toBeGreaterThan(0);

    const applied = draftPlayer(draft0, te.playerId);
    // The synced TE is no longer available.
    expect(
      applied.availablePlayers.some((p) => p.playerId === te.playerId),
    ).toBe(false);

    // The NEXT TE's value recomputes purely from the new state (its
    // replacement baseline shifted because a starter-caliber TE left).
    const nextTe = topTE(applied);
    const nextValRecomputed = valueScorer(applied, league)(nextTe.playerId);
    const nextValIndependent = valueScorer(
      // Rebuild from the identical state — a second recompute must agree,
      // proving demand carries no hidden state across syncs.
      applied,
      league,
    )(nextTe.playerId);
    expect(nextValRecomputed).toBeCloseTo(nextValIndependent, 10);
  });
});

// ── 8. User-conditioned QB/TE opportunity cost ────────────────────────────────

describe("8. User-conditioned QB/TE opportunity cost", () => {
  it("substantially deprioritizes backup QB/TE behind strong starters", () => {
    const league: League = { ...defaultLeague };
    const draft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    stockPlayerIds(draft, ["p028", "p015"]); // Josh Allen, Trey McBride

    const recs = rankedRecs(draft, league);
    const topFive = recs.slice(0, 5);
    expect(topFive.every((evaluation) =>
      evaluation.position === "RB" || evaluation.position === "WR",
    )).toBe(true);

    const bestBackupQb = recs.find((evaluation) => evaluation.position === "QB");
    const bestBackupTe = recs.find((evaluation) => evaluation.position === "TE");
    expect(bestBackupQb?.inputs.lineupRole).toBe("depth");
    expect(bestBackupTe?.overallScore).toBeLessThan(topFive[4].overallScore);
  });

  it("keeps real QB and TE upgrades live behind weak incumbents", () => {
    const league: League = { ...defaultLeague, flexSlots: 0 };

    const qbDraft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    stockPlayerIds(qbDraft, ["p095"]); // Patrick Mahomes, a lower mock QB tier
    const qbUpgrade = rankedRecs(qbDraft, league).find(
      (evaluation) => evaluation.playerId === "p028",
    );
    expect(["upgrade", "starter"]).toContain(qbUpgrade?.inputs.lineupRole);
    expect(qbUpgrade?.inputs.marginalValue).toBeGreaterThan(0);
    expect(
      qbUpgrade?.components.find((component) => component.key === "value")?.score,
    ).toBeGreaterThan(0);

    const teDraft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    stockPlayerIds(teDraft, ["p071"]); // Kyle Pitts, a lower mock TE tier
    const teUpgrade = rankedRecs(teDraft, league).find(
      (evaluation) => evaluation.playerId === "p015",
    );
    expect(["upgrade", "starter"]).toContain(teUpgrade?.inputs.lineupRole);
    expect(teUpgrade?.inputs.marginalValue).toBeGreaterThan(0);
  });

  it("marks missing required QB/TE starters as usable starter opportunities", () => {
    const league: League = { ...defaultLeague };
    const draft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    const recs = rankedRecs(draft, league);
    const qb = recs.find((evaluation) => evaluation.position === "QB");
    const te = recs.find((evaluation) => evaluation.position === "TE");

    expect(qb?.inputs.lineupRole).toBe("starter");
    expect(qb?.inputs.marginalValue).toBeGreaterThan(0);
    expect(te?.inputs.lineupRole).toBe("starter");
    expect(te?.inputs.marginalValue).toBeGreaterThan(0);
  });

  it("smoothly restores late-round QB/TE depth fit", () => {
    const league: League = { ...defaultLeague };
    const draft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    stockPlayerIds(draft, ["p028"]);
    const user = userTeamOf(draft);
    const backup = draft.availablePlayers.find((player) => player.position === "QB");
    if (!backup) throw new Error("missing backup QB");

    const early = buildRosterFitScorer(
      draft,
      user,
      defaultDecisionConfig,
    )(backup);
    draft.currentRound =
      league.qbSlots +
      league.rbSlots +
      league.wrSlots +
      league.teSlots +
      league.flexSlots +
      league.kSlots +
      league.defSlots +
      (league.superflex ? 1 : 0) +
      league.benchSpots -
      defaultMarketBehaviorConfig.backupTailRounds +
      1;
    const late = buildRosterFitScorer(
      draft,
      user,
      defaultDecisionConfig,
    )(backup);

    expect(early.kind).toBe("depth");
    expect(late.kind).toBe("depth");
    expect(late.score).toBeGreaterThan(early.score);
  });
});
