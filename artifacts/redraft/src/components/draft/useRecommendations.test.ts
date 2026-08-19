import { describe, expect, it } from "vitest";
import {
  decisionSnapshotForRecommendation,
  recommendationStateRevision,
  type RecommendationData,
} from "./useRecommendations";
import { createDraft, draftPlayer } from "@/lib/draft/engine";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { defaultLeague } from "@/lib/league";
import type { DecisionEvaluation } from "@/lib/decision/decisionModels";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";

const profile: UserDraftProfile = {
  version: 2,
  updatedAt: "2026-08-19T12:00:00.000Z",
  preferenceStrength: "balanced",
  players: {},
  rankings: [],
};

function evaluation(playerId: string): DecisionEvaluation {
  return {
    playerId,
    playerName: playerId,
    position: "WR",
    overallScore: 9,
    inputs: {
      playerId,
      valueScore: 1,
      availabilityScore: 1,
      rosterFitScore: 1,
      marketPressureScore: 1,
      userPreferenceScore: 1,
      lineupRole: "starter",
      marginalValue: 3,
    },
    contributions: {
      value: 1,
      availability: 1,
      rosterFit: 1,
      marketPressure: 1,
      userPreference: 1,
    },
    explanation: {
      headline: "Top recommendation",
      topPositiveFactors: [
        { component: "rosterFit", contribution: 1, detail: "Fit" },
      ],
      warnings: [],
    },
  };
}

describe("recommendation evidence revision", () => {
  it("refuses prior-pick evidence during an immediate consecutive pick", () => {
    const league = { ...defaultLeague, name: "Revision test" };
    const before = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    const data: RecommendationData = {
      status: "ready",
      revision: recommendationStateRevision(before, profile),
      evaluations: [evaluation("p002")],
      forecast: null,
    };
    expect(
      decisionSnapshotForRecommendation(before, profile, data, "p002")
        ?.recommendationRank,
    ).toBe(1);

    const after = draftPlayer(before, "p001");
    expect(after.currentOverallPick).toBe(2);
    expect(
      decisionSnapshotForRecommendation(after, profile, data, "p002"),
    ).toBeUndefined();

    const rapidSecondPick = draftPlayer(after, "p002", {
      decisionSnapshot: decisionSnapshotForRecommendation(
        after,
        profile,
        data,
        "p002",
      ),
    });
    expect(rapidSecondPick.draftHistory[1].decisionSnapshot).toBeUndefined();
  });

  it("refuses evidence computed before the active profile changed", () => {
    const league = { ...defaultLeague, name: "Profile revision test" };
    const draft = createDraft(league, MOCK_PLAYERS, { userDraftSlot: 1 });
    const data: RecommendationData = {
      status: "ready",
      revision: recommendationStateRevision(draft, profile),
      evaluations: [evaluation("p002")],
      forecast: null,
    };
    const updatedProfile: UserDraftProfile = {
      ...profile,
      players: { p002: { fade: true } },
      // Deliberately retain the same timestamp to prove the content fingerprint
      // also protects exact-timestamp server-wins merges.
      updatedAt: profile.updatedAt,
    };

    expect(
      decisionSnapshotForRecommendation(
        draft,
        updatedProfile,
        data,
        "p002",
      ),
    ).toBeUndefined();
  });
});