import { describe, expect, it } from "vitest";
import { defaultLeague, type League } from "@/lib/league";
import { createDraft } from "@/lib/draft/engine";
import type { Draft, Player, PlayerSeed, Position } from "@/lib/draft/models";
import { EMPTY_PROJECTION_STATS } from "@/lib/projections/types";
import type { PlayerValue } from "@/lib/values/playerValueService";
import { computePlayerValues } from "@/lib/values/playerValueService";
import { buildRosterFitScorer, buildValueEvaluator } from "./decisionScoring";
import { defaultDecisionConfig } from "./decisionConfig";

interface TestPlayer {
  id: string;
  position: Position;
  points: number;
}

function seed({ id, position }: TestPlayer): PlayerSeed {
  return {
    playerId: id,
    name: id,
    position,
    nflTeam: "TST",
    adp: 100,
    byeWeek: 1,
    defaultProjection: {
      source: "test",
      stats: { ...EMPTY_PROJECTION_STATS },
    },
  };
}

function setup(
  roster: TestPlayer[],
  available: TestPlayer[],
  leagueOverrides: Partial<League> = {},
): { draft: Draft; values: Map<string, PlayerValue> } {
  const league: League = {
    ...defaultLeague,
    size: 1,
    qbSlots: 1,
    rbSlots: 2,
    wrSlots: 2,
    teSlots: 1,
    flexSlots: 1,
    kSlots: 0,
    defSlots: 0,
    benchSpots: 6,
    ...leagueOverrides,
  };
  const all = [...roster, ...available];
  const draft = createDraft(league, all.map(seed));
  const user = draft.teams[0];
  const rosterIds = new Set(roster.map((p) => p.id));
  user.roster = draft.availablePlayers
    .filter((p) => rosterIds.has(p.playerId))
    .map((p) => ({ ...p, draftedByTeamId: user.id }));
  draft.availablePlayers = draft.availablePlayers.filter(
    (p) => !rosterIds.has(p.playerId),
  );

  const values = new Map<string, PlayerValue>();
  for (const player of all) {
    values.set(player.id, {
      playerId: player.id,
      fantasyPoints: player.points,
      overallRank: 1,
      positionalRank: 1,
      scoringFingerprint: "test",
      projectionSource: "test",
    });
  }
  return { draft, values };
}

function player(draft: Draft, id: string): Player {
  const found = draft.availablePlayers.find((p) => p.playerId === id);
  if (!found) throw new Error(`Missing available test player ${id}`);
  return found;
}

describe("user-conditioned lineup value", () => {
  it("makes a backup QB behind a stronger incumbent pure depth while starters remain", () => {
    const { draft, values } = setup(
      [{ id: "elite-qb", position: "QB", points: 360 }],
      [
        { id: "backup-qb", position: "QB", points: 300 },
        { id: "starter-rb", position: "RB", points: 240 },
        { id: "starter-wr", position: "WR", points: 230 },
      ],
    );
    const evaluate = buildValueEvaluator(draft, draft.teams[0], values);

    const qb = evaluate(player(draft, "backup-qb").playerId);
    const rb = evaluate(player(draft, "starter-rb").playerId);

    expect(qb.marginalValue).toBe(0);
    expect(qb.lineupRole).toBe("depth");
    expect(qb.replacementBaseline).toBe(360);
    expect(qb.score).toBe(0);
    expect(rb.marginalValue).toBeGreaterThan(0);
    expect(rb.score).toBeGreaterThan(qb.score);
  });

  it("guards an empty QB slot with replacement opportunity cost", () => {
    const { draft, values } = setup(
      [
        { id: "rb-1", position: "RB", points: 240 },
        { id: "rb-2", position: "RB", points: 230 },
        { id: "wr-1", position: "WR", points: 235 },
        { id: "wr-2", position: "WR", points: 225 },
        { id: "te-1", position: "TE", points: 200 },
      ],
      [
        { id: "late-qb", position: "QB", points: 300 },
        { id: "qb-replacement", position: "QB", points: 295 },
        { id: "strong-rb", position: "RB", points: 280 },
        { id: "rb-replacement", position: "RB", points: 175 },
        { id: "wr-replacement", position: "WR", points: 170 },
      ],
    );
    const valueOf = buildValueEvaluator(draft, draft.teams[0], values);
    const fitOf = buildRosterFitScorer(draft, draft.teams[0], {
      ...defaultDecisionConfig,
      rosterFitOpportunityGuard: 1,
    });
    const qbValue = valueOf("late-qb");
    const rbValue = valueOf("strong-rb");
    const qbScore =
      qbValue.score +
      fitOf(player(draft, "late-qb"), qbValue.score).score * 0.8;
    const rbScore =
      rbValue.score +
      fitOf(player(draft, "strong-rb"), rbValue.score).score * 0.8;

    expect(qbValue.marginalValue).toBeLessThan(rbValue.marginalValue);
    expect(rbScore).toBeGreaterThan(qbScore);
  });

  it("rewards a QB who meaningfully upgrades a weak incumbent", () => {
    const { draft, values } = setup(
      [{ id: "weak-qb", position: "QB", points: 220 }],
      [
        { id: "upgrade-qb", position: "QB", points: 330 },
        { id: "starter-rb", position: "RB", points: 240 },
      ],
    );
    const result = buildValueEvaluator(draft, draft.teams[0], values)(
      player(draft, "upgrade-qb").playerId,
    );

    expect(result.marginalValue).toBe(110);
    expect(result.replacementBaseline).toBe(220);
    expect(result.lineupRole).toBe("upgrade");
    expect(result.displacedPlayerName).toBe("weak-qb");
    expect(result.score).toBeGreaterThan(0);
  });

  it("lets exceptional value surface even when the position is filled", () => {
    const { draft, values } = setup(
      [{ id: "good-te", position: "TE", points: 210 }],
      [
        { id: "exceptional-te", position: "TE", points: 290 },
        { id: "starter-rb", position: "RB", points: 250 },
      ],
      { flexSlots: 0 },
    );
    const result = buildValueEvaluator(draft, draft.teams[0], values)(
      player(draft, "exceptional-te").playerId,
    );

    expect(result.marginalValue).toBe(80);
    expect(result.lineupRole).toBe("upgrade");
    expect(result.score).toBeGreaterThan(0);
  });

  it("recognizes a candidate who wins the user's open FLEX opportunity", () => {
    const { draft, values } = setup(
      [
        { id: "qb", position: "QB", points: 320 },
        { id: "rb-1", position: "RB", points: 280 },
        { id: "rb-2", position: "RB", points: 270 },
        { id: "wr-1", position: "WR", points: 275 },
        { id: "wr-2", position: "WR", points: 265 },
        { id: "te-1", position: "TE", points: 240 },
      ],
      [
        { id: "flex-te", position: "TE", points: 220 },
        { id: "depth-qb", position: "QB", points: 280 },
      ],
    );
    const result = buildValueEvaluator(draft, draft.teams[0], values)(
      player(draft, "flex-te").playerId,
    );

    expect(result.marginalValue).toBeGreaterThan(0);
    expect(result.lineupRole).toBe("flex");
  });

  it("preserves legitimate second-QB value in superflex and 2QB leagues", () => {
    const roster = [{ id: "qb-1", position: "QB" as const, points: 330 }];
    const available = [
      { id: "qb-2", position: "QB" as const, points: 300 },
      { id: "rb", position: "RB" as const, points: 250 },
    ];

    const superflex = setup(roster, available, { superflex: true });
    const sfResult = buildValueEvaluator(
      superflex.draft,
      superflex.draft.teams[0],
      superflex.values,
    )(
      player(superflex.draft, "qb-2").playerId,
    );
    expect(sfResult.marginalValue).toBeGreaterThan(0);
    expect(sfResult.lineupRole).toBe("superflex");

    const twoQb = setup(roster, available, { qbSlots: 2, flexSlots: 0 });
    const twoQbResult = buildValueEvaluator(
      twoQb.draft,
      twoQb.draft.teams[0],
      twoQb.values,
    )(
      player(twoQb.draft, "qb-2").playerId,
    );
    expect(twoQbResult.marginalValue).toBeGreaterThan(0);
    expect(twoQbResult.lineupRole).toBe("starter");
  });

  it("preserves a second TE starter but treats a third TE as depth", () => {
    const { draft, values } = setup(
      [
        { id: "te-1", position: "TE", points: 260 },
        { id: "te-2", position: "TE", points: 230 },
      ],
      [
        { id: "te-3", position: "TE", points: 210 },
        { id: "te-upgrade", position: "TE", points: 250 },
      ],
      { teSlots: 2, flexSlots: 0 },
    );
    const evaluate = buildValueEvaluator(draft, draft.teams[0], values);

    expect(evaluate(player(draft, "te-3").playerId).lineupRole).toBe("depth");
    const upgrade = evaluate(player(draft, "te-upgrade").playerId);
    expect(upgrade.lineupRole).toBe("upgrade");
    expect(upgrade.marginalValue).toBe(20);
  });

  it("attributes a dedicated-to-FLEX reshuffle to the FLEX replacement actually removed", () => {
    const { draft, values } = setup(
      [
        { id: "qb", position: "QB", points: 320 },
        { id: "rb-1", position: "RB", points: 280 },
        { id: "rb-2", position: "RB", points: 270 },
        { id: "wr-1", position: "WR", points: 275 },
        { id: "wr-2", position: "WR", points: 265 },
        { id: "incumbent-te", position: "TE", points: 240 },
      ],
      [
        { id: "better-te", position: "TE", points: 260 },
        { id: "rb-replacement", position: "RB", points: 220 },
        { id: "rb-tail", position: "RB", points: 100 },
      ],
    );
    const result = buildValueEvaluator(draft, draft.teams[0], values)(
      "better-te",
    );

    expect(result.lineupRole).toBe("flex");
    expect(result.displacedPlayerName).toBeUndefined();
    expect(result.replacementBaseline).toBe(100);
  });

  it("attributes a QB reshuffle to the superflex replacement actually removed", () => {
    const { draft, values } = setup(
      [{ id: "incumbent-qb", position: "QB", points: 330 }],
      [
        { id: "better-qb", position: "QB", points: 350 },
        { id: "qb-replacement", position: "QB", points: 300 },
        { id: "qb-tail", position: "QB", points: 250 },
      ],
      { superflex: true, flexSlots: 0 },
    );
    const result = buildValueEvaluator(draft, draft.teams[0], values)(
      "better-qb",
    );

    expect(result.lineupRole).toBe("superflex");
    expect(result.displacedPlayerName).toBeUndefined();
    expect(result.replacementBaseline).toBe(300);
  });

  it("fills every configured K/DST slot with the dedicated replacement baseline", () => {
    const league: League = {
      ...defaultLeague,
      size: 1,
      qbSlots: 0,
      rbSlots: 0,
      wrSlots: 0,
      teSlots: 0,
      flexSlots: 0,
      superflex: false,
      kSlots: 2,
      defSlots: 0,
      benchSpots: 1,
    };
    const seeds: PlayerSeed[] = [
      "candidate-k",
      "second-starter-k",
      "replacement-k",
    ].map(
      (id, index) => ({
        playerId: id,
        name: id,
        position: "K",
        nflTeam: "TST",
        adp: index + 1,
        byeWeek: 1,
        defaultProjection: {
          source: "test",
          stats: { ...EMPTY_PROJECTION_STATS },
        },
      }),
    );
    const draft = createDraft(league, seeds);
    const values = new Map<string, PlayerValue>([
      [
        "candidate-k",
        {
          playerId: "candidate-k",
          fantasyPoints: 12,
          overallRank: 1,
          positionalRank: 1,
          scoringFingerprint: "test",
          projectionSource: "test",
        },
      ],
      [
        "second-starter-k",
        {
          playerId: "second-starter-k",
          fantasyPoints: 10,
          overallRank: 2,
          positionalRank: 2,
          scoringFingerprint: "test",
          projectionSource: "test",
        },
      ],
      [
        "replacement-k",
        {
          playerId: "replacement-k",
          fantasyPoints: 8,
          overallRank: 3,
          positionalRank: 3,
          scoringFingerprint: "test",
          projectionSource: "test",
        },
      ],
    ]);
    const result = buildValueEvaluator(draft, draft.teams[0], values)(
      "candidate-k",
    );

    expect(result.marginalValue).toBe(4);
    expect(result.replacementBaseline).toBe(8);
    expect(result.lineupRole).toBe("starter");
  });

  it("uses the league's TE-premium projection when measuring marginal value", () => {
    const teSeed = (id: string, receptions: number): PlayerSeed => ({
      playerId: id,
      name: id,
      position: "TE",
      nflTeam: "TST",
      adp: receptions === 100 ? 1 : 2,
      byeWeek: 1,
      defaultProjection: {
        source: "test",
        stats: { ...EMPTY_PROJECTION_STATS, receptions },
      },
    });
    const baseLeague: League = {
      ...defaultLeague,
      size: 1,
      qbSlots: 0,
      rbSlots: 0,
      wrSlots: 0,
      teSlots: 1,
      flexSlots: 0,
      superflex: false,
      kSlots: 0,
      defSlots: 0,
      benchSpots: 1,
      receptionPoints: 1,
    };
    const seeds = [teSeed("candidate-te", 100), teSeed("replacement-te", 50)];

    const standardDraft = createDraft(
      { ...baseLeague, tePremium: false, tePremiumBonus: 0.5 },
      seeds,
    );
    const standardValues = computePlayerValues(
      standardDraft.availablePlayers,
      standardDraft.leagueSettings,
    );
    const standard = buildValueEvaluator(
      standardDraft,
      standardDraft.teams[0],
      standardValues,
    )("candidate-te");

    const premiumDraft = createDraft(
      { ...baseLeague, tePremium: true, tePremiumBonus: 0.5 },
      seeds,
    );
    const premiumValues = computePlayerValues(
      premiumDraft.availablePlayers,
      premiumDraft.leagueSettings,
    );
    const premium = buildValueEvaluator(
      premiumDraft,
      premiumDraft.teams[0],
      premiumValues,
    )("candidate-te");

    expect(standard.marginalValue).toBe(50);
    expect(premium.marginalValue).toBe(75);
    expect(premium.marginalValue).toBeGreaterThan(standard.marginalValue);
  });
});