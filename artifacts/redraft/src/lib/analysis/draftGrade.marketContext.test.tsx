import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DraftGradeCard } from "@/components/draft/DraftGradeCard";
import { computeDraftGrade } from "./draftGrade";
import { combineDecisions, computeDecisionInputs } from "@/lib/decision/decisionEngine";
import { PREFERENCE_STRENGTH_WEIGHTS } from "@/lib/decision/decisionConfig";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import {
  buildPlayerPool,
  draftMarketContext,
  resolveMarketData,
} from "@/lib/market/marketDataProvider";
import type { Forecast } from "@/lib/forecast/forecastModels";
import type { PickDecisionSnapshot } from "@/lib/draft/models";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";
import { defaultLeague } from "@/lib/league";

const league = {
  ...defaultLeague,
  name: "Market snapshot regression",
  scoring: "Full PPR" as const,
};

function emptyForecast(): Forecast {
  return {
    fromOverallPick: 69,
    userNextOverallPick: 76,
    windowSize: 7,
    simulations: 1,
    seed: 1,
    userProxyPickIncluded: false,
    players: [],
    positions: [],
    teams: [],
    records: [],
  };
}

describe("draft grade market context", () => {
  it("keeps an advisor-backed p113 pick tied to the same Sleeper ADP baseline", () => {
    const sleeper = resolveMarketData({
      selection: { adpProviderId: "sleeper" },
      format: "Full PPR",
    });
    const espn = resolveMarketData({
      selection: { adpProviderId: "espn" },
      format: "Full PPR",
    });
    const pool = buildPlayerPool(sleeper, league);
    expect(pool.find((player) => player.playerId === "p113")?.adp).toBe(112.9);
    expect(
      buildPlayerPool(espn, league).find(
        (player) => player.playerId === "p113",
      )?.adp,
    ).toBe(157);

    let draft = createDraft(league, pool, {
      userDraftSlot: 1,
      marketContext: draftMarketContext(sleeper),
    });
    draft = {
      ...draft,
      currentOverallPick: 69,
      currentRound: 6,
      currentPick: 9,
      currentTeamOnClock: "team-1",
      draftDirection: "reverse",
    };

    const profile: UserDraftProfile = {
      version: 2,
      updatedAt: "2026-08-19T12:00:00.000Z",
      preferenceStrength: "absolute",
      players: { p113: { rankOverride: 1, favorite: true } },
      rankings: ["p113"],
    };
    const config = {
      weights: {
        userPreference:
          PREFERENCE_STRENGTH_WEIGHTS[profile.preferenceStrength],
      },
    };
    const evaluations = combineDecisions(
      computeDecisionInputs(
        draft,
        league,
        emptyForecast(),
        config,
        profile,
      ),
      config,
    ).sort((a, b) => b.overallScore - a.overallScore);
    const reed = evaluations.find(
      (evaluation) => evaluation.playerId === "p113",
    )!;
    const recommendationRank =
      evaluations.findIndex((evaluation) => evaluation.playerId === "p113") + 1;
    expect(recommendationRank).toBe(1);

    const snapshot: PickDecisionSnapshot = {
      recommendationRank,
      overallScore: reed.overallScore,
      positiveFactors: reed.explanation.topPositiveFactors.map(
        (factor) => factor.component,
      ),
      lineupRole: reed.inputs.lineupRole,
      marginalValue: reed.inputs.marginalValue,
    };
    draft = draftPlayer(draft, "p113", { decisionSnapshot: snapshot });

    const grade = computeDraftGrade(draft)!;
    expect(grade.marketLabel).toBe("Sleeper market");
    expect(grade.biggestReach?.marketAdp).toBe(112.9);
    expect(grade.biggestReach?.adpDelta).toBeCloseTo(-43.9);
    expect(
      grade.biggestReach?.pick.decisionSnapshot?.recommendationRank,
    ).toBe(1);

    render(<DraftGradeCard draft={draft} />);
    expect(screen.getByText(/Earliest vs Sleeper market:/)).toBeTruthy();
    expect(
      screen.getByText(/The advisor ranked this player #1 at that pick/),
    ).toBeTruthy();
    expect(screen.queryByText(/Biggest reach:/)).toBeNull();
  });

  it("keeps missing Yahoo ADP neutral and reports the uncovered pick", () => {
    let draft = createDraft(
      league,
      [
        {
          ...buildPlayerPool(
            resolveMarketData({ format: "Half PPR" }),
            league,
          )[0],
          adp: 999,
        },
      ],
      {
        userDraftSlot: 1,
        marketContext: {
          resolverVersion: "test",
          adp: {
            providerId: "yahoo",
            providerLabel: "Yahoo",
            format: "Full PPR",
            lastUpdated: "test",
          },
          projections: {
            providerId: "draftiqu",
            providerLabel: "Set the Edge Default",
            format: "Full PPR",
            lastUpdated: "test",
          },
        },
      },
    );
    draft = draftPlayer(draft, draft.availablePlayers[0].playerId);
    const grade = computeDraftGrade(draft)!;
    const timing = grade.components.find((component) => component.key === "value")!;

    expect(timing.score).toBe(5);
    expect(timing.detail).toContain("No Yahoo ADP values were available");
    expect(grade.marketPickCount).toBe(0);
    expect(grade.marketMissingPickCount).toBe(1);
  });
});