import { describe, expect, it } from "vitest";
import { createDraft } from "@/lib/draft/engine";
import type { Draft, DraftPick, Player, PlayerSeed } from "@/lib/draft/models";
import { defaultLeague, type League } from "@/lib/league";
import { EMPTY_PROJECTION_STATS } from "@/lib/projections/types";
import { computeDraftGrade, optimalLineupPoints } from "./draftGrade";
import { computeDraftCapitalEfficiencyAudit } from "./draftCapitalEfficiency";

function seed(id: string, position: string, projectedPoints: number): PlayerSeed {
  return {
    playerId: id,
    name: id,
    position,
    nflTeam: "TST",
    adp: 100,
    byeWeek: 1,
    defaultProjection: {
      source: "test",
      stats: {
        ...EMPTY_PROJECTION_STATS,
        receivingYards: projectedPoints * 10,
      },
    },
  };
}

function player(id: string, position: string, projectedPoints: number): Player {
  const value = seed(id, position, projectedPoints);
  return {
    ...value,
    draftedByTeamId: null,
    customProjection: null,
    activeProjection: value.defaultProjection,
  };
}

function league(overrides: Partial<League>): League {
  return {
    ...defaultLeague,
    size: 8,
    qbSlots: 0,
    rbSlots: 0,
    wrSlots: 0,
    teSlots: 0,
    flexSlots: 0,
    kSlots: 0,
    defSlots: 0,
    benchSpots: 2,
    ...overrides,
  };
}

function rosterDraft(settings: League, rosters: Player[][]): Draft {
  const pool = rosters.flat().map((entry) => ({
    ...entry,
    defaultProjection: entry.defaultProjection,
  }));
  const draft = createDraft(settings, pool, { userDraftSlot: 1 });
  return {
    ...draft,
    teams: draft.teams.map((team, index) => ({
      ...team,
      roster: rosters[index] ?? [],
    })),
    availablePlayers: [],
    draftedPlayers: rosters.flat(),
  };
}

function component(draft: Draft, key: string): number {
  return computeDraftGrade(draft)!.components.find((entry) => entry.key === key)!
    .score;
}

function capitalComparison(
  settings: League,
  first: Player,
  selected: Player,
  need: Player,
) {
  const draft = rosterDraft(settings, [[first, selected], [need]]);
  const userId = draft.teams[0].id;
  const history: DraftPick[] = [
    {
      overallPick: 1, round: 1, pickInRound: 1, teamId: userId,
      player: first, isKeeper: false,
    },
    {
      overallPick: 2, round: 2, pickInRound: 1, teamId: userId,
      player: selected, isKeeper: false,
    },
  ];
  return computeDraftCapitalEfficiencyAudit({ ...draft, draftHistory: history }, userId)
    .entries[1];
}

describe("four-part draft grade", () => {
  it("has exact component maxima, totals deterministically, and scores separation", () => {
    const settings = league({ wrSlots: 1 });
    const near = rosterDraft(settings, [
      [player("user", "WR", 90)],
      [player("best", "WR", 100)],
      ...Array.from({ length: 6 }, (_, index) => [
        player(`low-${index}`, "WR", index * 10),
      ]),
    ]);
    const far = structuredClone(near);
    far.teams[0].roster = [player("user-far", "WR", 50)];

    const grade = computeDraftGrade(near)!;
    expect(grade.components.map(({ max }) => max)).toEqual([50, 30, 10, 10]);
    expect(grade.grade).toBe(
      grade.components.reduce((sum, entry) => sum + entry.score, 0),
    );
    expect(computeDraftGrade(structuredClone(near))).toEqual(grade);
    expect(component(near, "lineup")).toBeGreaterThan(component(far, "lineup"));
  });

  it("uses only players selected into legal flex and superflex lineups", () => {
    const qb1 = player("qb1", "QB", 100);
    const qb2 = player("qb2", "QB", 60);
    const wr = player("wr", "WR", 50);
    const rb = player("rb", "RB", 70);
    const te = player("te", "TE", 40);
    expect(optimalLineupPoints([qb1, qb2, wr], league({ qbSlots: 1 }))).toBe(100);
    expect(
      optimalLineupPoints(
        [qb1, qb2, wr],
        league({ qbSlots: 1, superflex: true }),
      ),
    ).toBe(160);
    expect(
      optimalLineupPoints(
        [qb1, wr, rb, te],
        league({ flexSlots: 2 }),
      ),
    ).toBe(120);
  });

  it("values QB2 and TE2 more when league starters or premium make them useful", () => {
    const qbBase = [player("qb1", "QB", 100)];
    const qbDepth = [...qbBase, player("qb2", "QB", 80)];
    const oneQb = league({ qbSlots: 1 });
    const superflex = league({ qbSlots: 1, superflex: true });
    const oneQbGain =
      component(rosterDraft(oneQb, [qbDepth]), "construction") -
      component(rosterDraft(oneQb, [qbBase]), "construction");
    const sfGain =
      component(rosterDraft(superflex, [qbDepth]), "construction") -
      component(rosterDraft(superflex, [qbBase]), "construction");
    expect(sfGain).toBeGreaterThan(oneQbGain);

    const teBase = [player("te1", "TE", 80)];
    const teDepth = [...teBase, player("te2", "TE", 70)];
    const normal = league({ teSlots: 1 });
    const multiple = league({ teSlots: 2, tePremium: true });
    const normalGain =
      component(rosterDraft(normal, [teDepth]), "construction") -
      component(rosterDraft(normal, [teBase]), "construction");
    const multipleGain =
      component(rosterDraft(multiple, [teDepth]), "construction") -
      component(rosterDraft(multiple, [teBase]), "construction");
    expect(multipleGain).toBeGreaterThan(normalGain);
  });

  it("replays traded picks, excludes keepers/placeholders, and ignores ADP", () => {
    const settings = league({ wrSlots: 1 });
    const selected = player("selected", "WR", 90);
    const alternative = player("alternative", "WR", 80);
    const placeholder = player("placeholder-k-1", "K", 0);
    const draft = rosterDraft(settings, [[selected], [alternative]]);
    const picks: DraftPick[] = [
      {
        overallPick: 1,
        round: 1,
        pickInRound: 1,
        teamId: draft.teams[0].id,
        originalTeamId: draft.teams[1].id,
        player: selected,
        marketAdp: 1,
        isKeeper: false,
      },
      {
        overallPick: 2,
        round: 1,
        pickInRound: 2,
        teamId: draft.teams[0].id,
        player: alternative,
        isKeeper: true,
      },
      {
        overallPick: 3,
        round: 1,
        pickInRound: 3,
        teamId: draft.teams[0].id,
        player: placeholder,
        isKeeper: false,
      },
    ];
    const archived = {
      ...draft,
      draftHistory: picks,
      availablePlayers: [],
      draftedPlayers: [],
    };
    const before = computeDraftCapitalEfficiencyAudit(archived);
    const changedAdp = structuredClone(archived);
    changedAdp.draftHistory[0].marketAdp = 999;
    changedAdp.draftHistory[0].player.adp = 1;
    const after = computeDraftCapitalEfficiencyAudit(changedAdp);

    expect(before.entries).toHaveLength(1);
    expect(before.entries[0].pick.originalTeamId).toBe(draft.teams[1].id);
    expect(before.entries[0].lineupGain).toBe(90);
    expect(after.score).toBe(before.score);
    expect(after.rawScore).toBe(before.rawScore);
  });

  it("uses the next actual opportunity's replacement and weights early capital", () => {
    const settings = league({ wrSlots: 1 });
    const elite = player("elite", "WR", 90);
    const takenWhileWaiting = player("taken", "WR", 80);
    const replacement = player("replacement", "WR", 50);
    const draft = rosterDraft(settings, [[elite], [takenWhileWaiting], [replacement]]);
    const userId = draft.teams[0].id;
    const audit = computeDraftCapitalEfficiencyAudit(
      {
        ...draft,
        draftHistory: [
          { overallPick: 1, round: 1, pickInRound: 1, teamId: userId, player: elite, isKeeper: false },
          { overallPick: 2, round: 1, pickInRound: 2, teamId: draft.teams[1].id, player: takenWhileWaiting, isKeeper: false },
          { overallPick: 3, round: 3, pickInRound: 1, teamId: userId, player: replacement, isKeeper: false },
        ],
      },
      userId,
    );
    expect(audit.entries[0]).toMatchObject({
      nextOpportunityOverallPick: 3,
      replacementPoints: 50,
      waitCost: 40,
      capitalWeight: 1,
    });
    expect(audit.entries[1].capitalWeight).toBeLessThan(audit.entries[0].capitalWeight);
  });

  it("skips keeper and placeholder rows when finding the next traded opportunity", () => {
    const settings = league({ wrSlots: 1 });
    const elite = player("elite-traded", "WR", 90);
    const keeper = player("keeper-rb", "RB", 85);
    const placeholder = player("placeholder-k-sync", "K", 0);
    const takenWhileWaiting = player("taken-before-trade", "WR", 80);
    const replacement = player("replacement-at-trade", "WR", 50);
    const draft = rosterDraft(settings, [
      [elite, keeper, placeholder, replacement],
      [takenWhileWaiting],
    ]);
    const userId = draft.teams[0].id;
    const otherId = draft.teams[1].id;
    const audit = computeDraftCapitalEfficiencyAudit(
      {
        ...draft,
        draftHistory: [
          { overallPick: 1, round: 1, pickInRound: 1, teamId: userId, player: elite, isKeeper: false },
          { overallPick: 2, round: 1, pickInRound: 2, teamId: userId, player: keeper, isKeeper: true },
          { overallPick: 3, round: 1, pickInRound: 3, teamId: userId, player: placeholder, isKeeper: false },
          { overallPick: 4, round: 1, pickInRound: 4, teamId: otherId, player: takenWhileWaiting, isKeeper: false },
          {
            overallPick: 5,
            round: 1,
            pickInRound: 5,
            teamId: userId,
            originalTeamId: otherId,
            player: replacement,
            isKeeper: false,
          },
        ],
      },
      userId,
    );

    expect(audit.entries).toHaveLength(2);
    expect(audit.entries[0]).toMatchObject({
      nextOpportunityOverallPick: 5,
      replacementPoints: 50,
      waitCost: 40,
    });
    expect(audit.entries[1].pick.originalTeamId).toBe(otherId);
  });

  it("grades capital need, format-aware QB/TE utility, and useful late depth", () => {
    const firstQb = player("first-qb", "QB", 100);
    const secondQb = player("second-qb", "QB", 80);
    const neededWr = player("needed-wr", "WR", 80);
    const oneQbSecond = capitalComparison(
      league({ qbSlots: 1, wrSlots: 1 }),
      firstQb,
      secondQb,
      neededWr,
    );
    const neededWrPick = capitalComparison(
      league({ qbSlots: 1, wrSlots: 1 }),
      firstQb,
      neededWr,
      secondQb,
    );
    const superflexSecond = capitalComparison(
      league({ qbSlots: 1, wrSlots: 1, superflex: true }),
      firstQb,
      secondQb,
      neededWr,
    );
    expect(oneQbSecond.score).toBeLessThan(neededWrPick.score);
    expect(superflexSecond.score).toBeGreaterThan(oneQbSecond.score);

    const firstTe = player("first-te", "TE", 80);
    const secondTe = player("second-te", "TE", 70);
    const ordinaryTe = capitalComparison(
      league({ teSlots: 1, wrSlots: 1 }),
      firstTe,
      secondTe,
      neededWr,
    );
    const multiPremiumTe = capitalComparison(
      league({ teSlots: 2, wrSlots: 1, tePremium: true }),
      firstTe,
      secondTe,
      neededWr,
    );
    expect(multiPremiumTe.score).toBeGreaterThan(ordinaryTe.score);

    const lateDepth = capitalComparison(
      league({ rbSlots: 1, benchSpots: 4 }),
      player("starter-rb", "RB", 90),
      player("late-rb", "RB", 60),
      player("alt-rb", "RB", 55),
    );
    expect(neededWrPick.lineupGain).toBeGreaterThan(0);
    expect(lateDepth.depthUtility).toBeGreaterThan(0);
    expect(lateDepth.score).toBeGreaterThan(0);
  });
});