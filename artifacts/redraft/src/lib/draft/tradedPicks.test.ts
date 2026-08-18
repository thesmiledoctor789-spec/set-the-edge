// Traded draft-pick regression tests.
//
// A traded pick changes OWNERSHIP, never the chronological slot: the pick
// still occurs at the same overall number, but the receiving team makes the
// selection and the original owner's roster gets nothing at that slot.
import { describe, expect, it } from "vitest";
import {
  createDraft,
  draftPlayer,
  ownerTeamIdForOverall,
  overallPickForSlot,
  slotForOverall,
  undoLastPick,
  type TradedPickAssignment,
} from "./engine";
import type { Draft, PlayerSeed } from "./models";
import { rosterSpotsPerTeam } from "./models";
import { buildBoardIndex, boardCellKey } from "./boardLayout";
import { deserializeDraft, serializeDraft } from "./serialization";
import { leagueFormSchema, defaultLeague, type League } from "@/lib/league";
import { EMPTY_PROJECTION_STATS } from "@/lib/projections/types";

// Small 8-team league, no K/DST, tiny rosters so tests stay fast.
function league(overrides: Partial<League> = {}): League {
  return leagueFormSchema.parse({
    ...defaultLeague,
    name: "Traded",
    size: 8,
    qbSlots: 1,
    rbSlots: 1,
    wrSlots: 1,
    teSlots: 0,
    flexSlots: 0,
    kSlots: 0,
    defSlots: 0,
    superflex: false,
    benchSpots: 1,
    ...overrides,
  });
}

/** Alphabetic-only name so name normalization keeps every player distinct
 *  (digits are stripped by the live matcher's normalization). */
function alphaName(i: number): string {
  let s = "";
  let n = i - 1;
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `Guy ${s}`;
}

function seed(i: number, position = "RB"): PlayerSeed {
  return {
    playerId: `p${i}`,
    name: alphaName(i),
    position,
    nflTeam: "FA",
    adp: i,
    byeWeek: 5,
    defaultProjection: { source: "test", stats: { ...EMPTY_PROJECTION_STATS } },
  };
}

function pool(n: number): PlayerSeed[] {
  return Array.from({ length: n }, (_, i) => {
    const pos = ["QB", "RB", "WR", "RB"][i % 4];
    return seed(i + 1, pos);
  });
}

/** Drain the draft: current on-clock team always takes the best available. */
function autoDraft(draft: Draft, picks: number): Draft {
  let d = draft;
  for (let i = 0; i < picks && !d.draftComplete; i++) {
    d = draftPlayer(d, d.availablePlayers[0].playerId);
  }
  return d;
}

const lg = league(); // 8 teams × 4 rounds = 32 picks
const SIZE = 8;
const TOTAL = 32;
const trade4: TradedPickAssignment[] = [{ round: 4, fromSlot: 1, toSlot: 3 }];

describe("ownership schedule", () => {
  it("no traded picks: schedule identical to plain snake", () => {
    const d = createDraft(lg, pool(40), { userDraftSlot: 1 });
    expect(d.pickOwnerOverrides).toEqual({});
    for (let overall = 1; overall <= TOTAL; overall++) {
      expect(ownerTeamIdForOverall(d, overall)).toBe(
        `team-${slotForOverall(SIZE, overall)}`,
      );
    }
  });

  it("traded pick keeps the chronological slot but changes the owner", () => {
    const d = createDraft(lg, pool(40), {
      userDraftSlot: 1,
      tradedPicks: trade4,
    });
    const overall = overallPickForSlot(lg, 1, 4); // slot 1's round-4 pick
    expect(d.pickOwnerOverrides[overall]).toBe("team-3");
    expect(ownerTeamIdForOverall(d, overall)).toBe("team-3");
    // Every other pick is untouched.
    for (let o = 1; o <= TOTAL; o++) {
      if (o === overall) continue;
      expect(ownerTeamIdForOverall(d, o)).toBe(`team-${slotForOverall(SIZE, o)}`);
    }
  });

  it("rejects invalid trades", () => {
    expect(() =>
      createDraft(lg, pool(40), {
        tradedPicks: [{ round: 99, fromSlot: 1, toSlot: 2 }],
      }),
    ).toThrow(/round 99/);
    expect(() =>
      createDraft(lg, pool(40), {
        tradedPicks: [{ round: 1, fromSlot: 2, toSlot: 2 }],
      }),
    ).toThrow(/itself/);
    expect(() =>
      createDraft(lg, pool(40), {
        tradedPicks: [
          { round: 2, fromSlot: 1, toSlot: 2 },
          { round: 2, fromSlot: 1, toSlot: 3 },
        ],
      }),
    ).toThrow(/traded more than once/);
  });
});

describe("draft flow with a missing user pick", () => {
  it("user's round-4 pick is made by the receiving team; user roster skips it", () => {
    let d = createDraft(lg, pool(40), {
      userDraftSlot: 1,
      tradedPicks: trade4,
    });
    d = autoDraft(d, TOTAL);
    expect(d.draftComplete).toBe(true);

    const user = d.teams.find((t) => t.isUserTeam)!;
    const team3 = d.teams.find((t) => t.id === "team-3")!;
    expect(user.roster).toHaveLength(3); // rounds 1–3 only
    expect(team3.roster).toHaveLength(5); // 4 own + received round-4 pick

    const overall = overallPickForSlot(lg, 1, 4);
    const traded = d.draftHistory.find((p) => p.overallPick === overall)!;
    expect(traded.teamId).toBe("team-3");
    expect(traded.originalTeamId).toBe("team-1");
    // The draft continued in order through the traded slot.
    expect(d.draftHistory.map((p) => p.overallPick)).toEqual(
      Array.from({ length: TOTAL }, (_, i) => i + 1),
    );
  });

  it("multiple missing picks and a received pick all resolve to their owners", () => {
    const trades: TradedPickAssignment[] = [
      { round: 2, fromSlot: 1, toSlot: 4 },
      { round: 3, fromSlot: 1, toSlot: 2 },
      { round: 4, fromSlot: 2, toSlot: 1 }, // user RECEIVES a pick
    ];
    let d = createDraft(lg, pool(40), { userDraftSlot: 1, tradedPicks: trades });
    d = autoDraft(d, TOTAL);
    const user = d.teams.find((t) => t.isUserTeam)!;
    // Lost rounds 2+3, gained one round-4 pick: 4 - 2 + 1 = 3.
    expect(user.roster).toHaveLength(3);
    const received = d.draftHistory.find(
      (p) => p.overallPick === overallPickForSlot(lg, 2, 4),
    )!;
    expect(received.teamId).toBe("team-1");
    expect(received.originalTeamId).toBe("team-2");
  });

  it("undo restores the receiving team as on the clock at a traded slot", () => {
    const overall = overallPickForSlot(lg, 1, 4);
    let d = createDraft(lg, pool(40), { userDraftSlot: 1, tradedPicks: trade4 });
    d = autoDraft(d, overall); // last pick made IS the traded pick
    expect(d.draftHistory[d.draftHistory.length - 1].teamId).toBe("team-3");
    const undone = undoLastPick(d);
    expect(undone.currentOverallPick).toBe(overall);
    expect(undone.currentTeamOnClock).toBe("team-3");
  });
});

describe("keepers + traded picks", () => {
  it("keeper + unrelated traded pick coexist", () => {
    let d = createDraft(lg, pool(40), {
      userDraftSlot: 1,
      tradedPicks: trade4,
      keepers: [{ draftSlot: 2, playerId: "p5", round: 2 }],
    });
    d = autoDraft(d, TOTAL + 4);
    expect(d.draftComplete).toBe(true);
    const keeperPick = d.draftHistory.find((p) => p.isKeeper)!;
    expect(keeperPick.teamId).toBe("team-2");
    expect(keeperPick.overallPick).toBe(overallPickForSlot(lg, 2, 2));
    const traded = d.draftHistory.find(
      (p) => p.overallPick === overallPickForSlot(lg, 1, 4),
    )!;
    expect(traded.teamId).toBe("team-3");
  });

  it("keeper consumes a RECEIVED traded pick in the affected round", () => {
    // Team 3 received slot 1's round-4 pick and keeps a player with it —
    // team 3's own round-4 pick is used by another keeper.
    let d = createDraft(lg, pool(40), {
      userDraftSlot: 1,
      tradedPicks: trade4,
      keepers: [
        { draftSlot: 3, playerId: "p9", round: 4 },
        { draftSlot: 3, playerId: "p10", round: 4 },
      ],
    });
    d = autoDraft(d, TOTAL + 4);
    const keeperPicks = d.draftHistory.filter((p) => p.isKeeper);
    expect(keeperPicks).toHaveLength(2);
    const overalls = keeperPicks.map((p) => p.overallPick).sort((a, b) => a - b);
    // Both round-4 picks owned by team 3: the received slot-1 pick and its own.
    expect(overalls).toEqual(
      [overallPickForSlot(lg, 1, 4), overallPickForSlot(lg, 3, 4)].sort(
        (a, b) => a - b,
      ),
    );
    for (const kp of keeperPicks) expect(kp.teamId).toBe("team-3");
  });

  it("keeper on a traded-away pick with no replacement throws", () => {
    expect(() =>
      createDraft(lg, pool(40), {
        tradedPicks: trade4,
        keepers: [{ draftSlot: 1, playerId: "p9", round: 4 }],
      }),
    ).toThrow(/owns no available pick/);
  });

  it("multiple keepers + multiple traded picks (existing keeper behavior intact)", () => {
    let d = createDraft(lg, pool(40), {
      userDraftSlot: 1,
      tradedPicks: [
        { round: 2, fromSlot: 4, toSlot: 2 },
        { round: 4, fromSlot: 1, toSlot: 3 },
      ],
      keepers: [
        { draftSlot: 1, playerId: "p3", round: 1 },
        { draftSlot: 2, playerId: "p7", round: 3 },
      ],
    });
    d = autoDraft(d, TOTAL + 4);
    expect(d.draftComplete).toBe(true);
    expect(d.draftHistory.filter((p) => p.isKeeper)).toHaveLength(2);
    expect(d.teams.find((t) => t.id === "team-1")!.roster).toHaveLength(3);
    expect(d.teams.find((t) => t.id === "team-2")!.roster).toHaveLength(5);
  });
});

describe("next-pick calculation", () => {
  it("engine clock skips the user's traded-away round", () => {
    const overall = overallPickForSlot(lg, 1, 4);
    let d = createDraft(lg, pool(40), { userDraftSlot: 1, tradedPicks: trade4 });
    // Advance to just before the traded slot.
    d = autoDraft(d, overall - 1);
    // On the clock now: team-3 (the receiving team), never team-1.
    expect(d.currentOverallPick).toBe(overall);
    expect(d.currentTeamOnClock).toBe("team-3");
  });

  it("user's next pick after round 3 is nothing (traded round 4)", () => {
    const afterRound3 = 24; // 3 rounds × 8 teams
    let d = createDraft(lg, pool(40), { userDraftSlot: 1, tradedPicks: trade4 });
    d = autoDraft(d, afterRound3);
    // Owner-aware scan: user owns no pick from overall 13..16.
    let userNext: number | null = null;
    for (let o = d.currentOverallPick; o <= TOTAL; o++) {
      if (ownerTeamIdForOverall(d, o) === "team-1") {
        userNext = o;
        break;
      }
    }
    expect(userNext).toBeNull();
  });
});

describe("board placement", () => {
  it("traded pick renders in the original slot's column with the actual team", () => {
    const overall = overallPickForSlot(lg, 1, 4);
    let d = createDraft(lg, pool(40), { userDraftSlot: 1, tradedPicks: trade4 });
    d = autoDraft(d, overall);
    const { index, conflicts } = buildBoardIndex({
      draftHistory: d.draftHistory,
      teamCount: SIZE,
    });
    expect(conflicts).toHaveLength(0);
    // The cell belongs to the ORIGINAL slot owner's column (team-1, round 4)…
    const cell = index.get(boardCellKey(4, "team-1"))!;
    expect(cell.overallPick).toBe(overall);
    // …but the pick itself was made by team-3.
    expect(cell.teamId).toBe("team-3");
    expect(cell.originalTeamId).toBe("team-1");
  });

  it("a team with two picks in one round occupies two distinct cells", () => {
    let d = createDraft(lg, pool(40), {
      userDraftSlot: 1,
      tradedPicks: trade4, // team-3 has two round-4 picks
    });
    d = autoDraft(d, TOTAL);
    const { index, conflicts } = buildBoardIndex({
      draftHistory: d.draftHistory,
      teamCount: SIZE,
    });
    expect(conflicts).toHaveLength(0);
    const receivedCell = index.get(boardCellKey(4, "team-1"))!;
    const ownCell = index.get(boardCellKey(4, "team-3"))!;
    expect(receivedCell.teamId).toBe("team-3");
    expect(ownCell.teamId).toBe("team-3");
    expect(receivedCell.overallPick).not.toBe(ownCell.overallPick);
  });
});

describe("persistence", () => {
  it("serialize → deserialize round-trips overrides and traded history", () => {
    let d = createDraft(lg, pool(40), { userDraftSlot: 1, tradedPicks: trade4 });
    d = autoDraft(d, TOTAL - 1);
    const restored = deserializeDraft(serializeDraft(d))!;
    expect(restored).not.toBeNull();
    expect(restored.pickOwnerOverrides).toEqual(d.pickOwnerOverrides);
    // Restored draft keeps drafting with correct ownership: the final pick
    // is the traded slot (slot 1's round-4 pick → team-3).
    expect(restored.currentTeamOnClock).toBe("team-3");
    const done = autoDraft(restored, 1);
    expect(done.draftComplete).toBe(true);
    expect(
      done.draftHistory.find((p) => p.originalTeamId)?.originalTeamId,
    ).toBe("team-1");
  });

  it("legacy snapshots without overrides deserialize to an empty map", () => {
    const d = createDraft(lg, pool(40), { userDraftSlot: 1 });
    const snap = serializeDraft(d) as Record<string, unknown>;
    delete snap.pickOwnerOverrides; // pre-traded-picks snapshot
    const restored = deserializeDraft(snap)!;
    expect(restored).not.toBeNull();
    expect(restored.pickOwnerOverrides).toEqual({});
    expect(autoDraft(restored, TOTAL).draftComplete).toBe(true);
  });
});

describe("live-draft reconciliation", () => {
  it("provider picks at a traded slot land on the receiving team", async () => {
    const { syncProviderPicks, buildPlayerMatcher } = await import(
      "@/lib/live/liveDraftEngine"
    );
    const players = pool(40);
    const d = createDraft(lg, players, { userDraftSlot: 1, tradedPicks: trade4 });
    const matcher = buildPlayerMatcher(players);
    const picks = Array.from({ length: TOTAL }, (_, i) => ({
      overallPick: i + 1,
      round: Math.ceil((i + 1) / SIZE),
      pickInRound: (i % SIZE) + 1,
      draftSlot: slotForOverall(SIZE, i + 1),
      playerName: alphaName(i + 1),
      position: ["QB", "RB", "WR", "RB"][i % 4],
      nflTeam: "FA",
      isKeeper: false,
    }));
    const result = syncProviderPicks(d, picks, matcher);
    expect(result.conflicts).toHaveLength(0);
    expect(result.applied).toHaveLength(TOTAL);
    const overall = overallPickForSlot(lg, 1, 4);
    const traded = result.draft.draftHistory.find(
      (p) => p.overallPick === overall,
    )!;
    expect(traded.teamId).toBe("team-3");
    expect(traded.originalTeamId).toBe("team-1");
    expect(result.draft.teams.find((t) => t.id === "team-1")!.roster).toHaveLength(3);
  });
});

describe("backward compatibility", () => {
  it("full draft without trades matches pre-feature behavior", () => {
    const big = league();
    let d = createDraft(big, pool(40), {
      userDraftSlot: 2,
      keepers: [{ draftSlot: 2, playerId: "p6", round: 2 }],
    });
    expect(rosterSpotsPerTeam(big)).toBe(4);
    d = autoDraft(d, TOTAL + 4);
    expect(d.draftComplete).toBe(true);
    for (const t of d.teams) expect(t.roster).toHaveLength(4);
    for (const p of d.draftHistory) {
      expect(p.originalTeamId).toBeUndefined();
      expect(p.teamId).toBe(`team-${slotForOverall(SIZE, p.overallPick)}`);
    }
  });
});
