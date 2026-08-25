// Recommendation Panel data hook — PRESENTATION LAYER ONLY.
//
// Orchestrates the existing engines (Forecast → Decision) when the user is
// on the clock. It never calculates recommendations itself: the highest
// Decision Engine evaluation IS the recommendation.
import { useEffect, useRef, useState } from "react";
import type {
  Draft,
  PickDecisionSnapshot,
} from "@/lib/draft/models";
import { forecastNextPick } from "@/lib/forecast/draftForecastEngine";
import type { Forecast } from "@/lib/forecast/forecastModels";
import {
  combineDecisions,
  computeDecisionInputs,
} from "@/lib/decision/decisionEngine";
import type { DecisionEvaluation } from "@/lib/decision/decisionModels";
import type { DecisionEvaluationPolicy } from "@/lib/decision/decisionModels";
import type { DecisionConfigInput } from "@/lib/decision/decisionConfig";
import { PREFERENCE_STRENGTH_WEIGHTS } from "@/lib/decision/decisionConfig";
import { useDraftProfile } from "@/lib/profile/draftProfileStore";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";

/** Simulations per forecast — enough for stable percentages, fast enough
 *  to feel instant in the draft room. */
const FORECAST_SIMULATIONS = 300;

export interface RecommendationData {
  status: "idle" | "loading" | "ready";
  /** Exact pick/history state these evaluations were computed against. */
  revision: string | null;
  /** Sorted by overallScore, descending. */
  evaluations: DecisionEvaluation[];
  forecast: Forecast | null;
}

function profileDecisionRevision(profile: UserDraftProfile): string {
  const preferences = Object.entries(profile.players)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([playerId, preference]) =>
        `${playerId}:${preference.rankOverride ?? ""}:${preference.tier ?? ""}:${preference.favorite ? 1 : 0}:${preference.fade ? 1 : 0}`,
    )
    .join("|");
  return `${profile.updatedAt}:${profile.preferenceStrength}:${profile.rankings.join(",")}:${preferences}`;
}

export function recommendationStateRevision(
  draft: Draft,
  profile: UserDraftProfile,
  policyId = "all-evaluations",
): string {
  const draftRevision = `${draft.currentOverallPick}:${draft.draftHistory
    .map(
      (pick) =>
        `${pick.overallPick}:${pick.teamId}:${pick.player.playerId}:${pick.isKeeper ? 1 : 0}`,
    )
    .join("|")}`;
  return `${draftRevision}::${profileDecisionRevision(profile)}::${policyId}`;
}

export function decisionSnapshotForRecommendation(
  draft: Draft,
  profile: UserDraftProfile,
  data: RecommendationData,
  playerId: string,
  policy?: DecisionEvaluationPolicy,
): PickDecisionSnapshot | undefined {
  if (
    data.status !== "ready" ||
    data.revision !==
      recommendationStateRevision(draft, profile, policy?.id)
  ) {
    return undefined;
  }
  const index = data.evaluations.findIndex(
    (evaluation) => evaluation.playerId === playerId,
  );
  const evaluation = data.evaluations[index];
  if (!evaluation) return undefined;
  return {
    recommendationRank: index + 1,
    overallScore: evaluation.overallScore,
    positiveFactors: evaluation.explanation.topPositiveFactors.map(
      (factor) => factor.component,
    ),
    lineupRole: evaluation.inputs.lineupRole,
    marginalValue: evaluation.inputs.marginalValue,
  };
}

export function useRecommendations(
  draft: Draft,
  enabled: boolean,
  profileOverride?: UserDraftProfile,
  options?: {
    policy?: DecisionEvaluationPolicy;
    decisionConfig?: DecisionConfigInput;
  },
): RecommendationData {
  const [data, setData] = useState<RecommendationData>({
    status: "idle",
    revision: null,
    evaluations: [],
    forecast: null,
  });
  const runIdRef = useRef(0);
  const activeProfile = useDraftProfile();
  const profile = profileOverride ?? activeProfile;

  const pick = draft.currentOverallPick;
  // Revision key: every mutation (pick OR undo) changes history length, so
  // undoing back to the same overall pick still recomputes — the pick
  // number alone does NOT uniquely identify the draft state.
  const revision = recommendationStateRevision(
    draft,
    profile,
    options?.policy?.id,
  );
  useEffect(() => {
    if (!enabled || draft.draftComplete) {
      setData({
        status: "idle",
        revision: null,
        evaluations: [],
        forecast: null,
      });
      return;
    }
    const runId = ++runIdRef.current;
    // Never expose evaluations from the previous pick while this draft state
    // is still being recomputed; a fast user action must not capture stale
    // advisor evidence on the next pick.
    setData({
      status: "loading",
      revision: null,
      evaluations: [],
      forecast: null,
    });
    let cancelled = false;
    (async () => {
      // Deterministic per state: re-renders never shuffle the recommendation.
      const forecast = await forecastNextPick(draft, FORECAST_SIMULATIONS, {
        seed: pick * 7919 + 17,
      });
      if (cancelled || runId !== runIdRef.current) return;
      // Strength slider drives ONLY the outer weight of the user
      // preference component; "off" fully ignores the profile.
      const config: DecisionConfigInput = {
        ...options?.decisionConfig,
        weights: {
          ...options?.decisionConfig?.weights,
          userPreference:
            PREFERENCE_STRENGTH_WEIGHTS[profile.preferenceStrength] ?? 0,
        },
      };
      const allEvaluations = combineDecisions(
        computeDecisionInputs(
          draft,
          draft.leagueSettings,
          forecast,
          config,
          profile,
        ),
        config,
      ).sort((a, b) => b.overallScore - a.overallScore);
      const evaluations = options?.policy
        ? allEvaluations.filter((evaluation) =>
            options.policy!.isEligible(
              draft,
              evaluation,
              allEvaluations,
            ),
          )
        : allEvaluations;
      setData({ status: "ready", revision, evaluations, forecast });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, revision, draft.draftComplete, profile.updatedAt]);

  return data;
}
