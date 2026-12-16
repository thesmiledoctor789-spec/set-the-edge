import { describe, expect, it } from "vitest";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import type { PlayerSeed } from "@/lib/draft/models";
import { defaultLeague } from "@/lib/league";
import { EMPTY_PROJECTION_STATS } from "@/lib/projections/types";
import {
  computeMarketTimingAudit,
  MARKET_TIMING_NEUTRAL_SCORE,
} from "./marketTiming";
import { computeDraftGrade } from "./draftGrade";

const marketContext = {
  resolverVersion: "test",
  adp: {
    providerId: "yahoo",
    providerLabel: "Yahoo",
    format: "Full PPR" as const,
    lastUpdated: "test",
  },
  projections: {
    providerId: "draftiqu",
    providerLabel: "Set the Edge Default",
    format: "Full PPR" as const,
    lastUpdated: "test",
  },
};

function seed(id: string, adp: number): PlayerSeed {
  return {
    playerId: id,
    name: id,
    position: "WR",
    nflTeam: "TST",
    adp,
    byeWeek: 1,
    defaultProjection: {
      source: "test",
      stats: { ...EMPTY_PROJECTION_STATS },
    },
  };
}

function oneTeamDraft(players: PlayerSeed[]) {
  return createDraft(
    {
      ...defaultLeague,
      size: 1,
      qbSlots: 0,
      rbSlots: 0,
      wrSlots: 0,
      teSlots: 0,
      flexSlots: 0,
      kSlots: 0,
      defSlots: 0,
      benchSpots: players.length,
    },
    players,
    { userDraftSlot: 1, marketContext },
  );
}

describe("Market Timing audit", () => {
  it("shows exact signed pick impact and keeps N/A out of the denominator", () => {
    let draft = oneTeamDraft([seed("covered", 1), seed("missing", 999)]);
    draft = draftPlayer(draft, "covered");
    draft = draftPlayer(draft, "missing");

    const audit = computeMarketTimingAudit(draft);
    expect(audit.coveredPickCount).toBe(1);
    expect(audit.missingPickCount).toBe(1);
    expect(audit.score).toBe(MARKET_TIMING_NEUTRAL_SCORE);
    expect(audit.entries).toMatchObject([
      {
        actualPick: 1,
        marketAdp: 1,
        adpDelta: 0,
        weightedDelta: 0,
        contribution: 0,
      },
      {
        actualPick: 2,
        marketAdp: null,
        adpDelta: null,
        weightedDelta: null,
        contribution: 0,
      },
    ]);
  });

  it("uses only pick-time market evidence and ignores advisor snapshots", () => {
    let draft = oneTeamDraft([seed("reach", 9)]);
    draft = draftPlayer(draft, "reach", {
      decisionSnapshot: {
        recommendationRank: 1,
        overallScore: 99,
        positiveFactors: ["value"],
      },
    });
    const before = computeMarketTimingAudit(draft);
    const beforeGrade = computeDraftGrade(draft)!;
    const altered = structuredClone(draft);
    altered.draftHistory[0].decisionSnapshot = {
      recommendationRank: 50,
      overallScore: -99,
      positiveFactors: ["rosterFit"],
    };
    altered.draftHistory[0].player.adp = 200;
    const after = computeMarketTimingAudit(altered);
    const afterGrade = computeDraftGrade(altered)!;

    expect(before.entries[0]).toMatchObject({
      actualPick: 1,
      marketAdp: 9,
      adpDelta: -8,
      contribution: -5,
    });
    expect(before.score).toBe(0);
    expect({
      score: after.score,
      rawScore: after.rawScore,
      coveredPickCount: after.coveredPickCount,
      missingPickCount: after.missingPickCount,
      evidence: after.entries.map((entry) => ({
        actualPick: entry.actualPick,
        marketAdp: entry.marketAdp,
        adpDelta: entry.adpDelta,
        contribution: entry.contribution,
      })),
    }).toEqual({
      score: before.score,
      rawScore: before.rawScore,
      coveredPickCount: before.coveredPickCount,
      missingPickCount: before.missingPickCount,
      evidence: before.entries.map((entry) => ({
        actualPick: entry.actualPick,
        marketAdp: entry.marketAdp,
        adpDelta: entry.adpDelta,
        contribution: entry.contribution,
      })),
    });
    expect(
      afterGrade.components.find((component) => component.key === "value"),
    ).toEqual(
      beforeGrade.components.find((component) => component.key === "value"),
    );
    expect(afterGrade.grade).toBe(beforeGrade.grade);
  });
});