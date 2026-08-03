// Recommendation Panel data hook — PRESENTATION LAYER ONLY.
//
// Orchestrates the existing engines (Forecast → Decision) when the user is
// on the clock. It never calculates recommendations itself: the highest
// Decision Engine evaluation IS the recommendation.
import { useEffect, useRef, useState } from "react";
import type { Draft } from "@/lib/draft/models";
import { forecastNextPick } from "@/lib/forecast/draftForecastEngine";
import type { Forecast } from "@/lib/forecast/forecastModels";
import {
  combineDecisions,
  computeDecisionInputs,
} from "@/lib/decision/decisionEngine";
import type { DecisionEvaluation } from "@/lib/decision/decisionModels";
import { PREFERENCE_STRENGTH_WEIGHTS } from "@/lib/decision/decisionConfig";
import { useDraftProfile } from "@/lib/profile/draftProfileStore";

/** Simulations per forecast — enough for stable percentages, fast enough
 *  to feel instant in the draft room. */
const FORECAST_SIMULATIONS = 300;

export interface RecommendationData {
  status: "idle" | "loading" | "ready";
  /** Sorted by overallScore, descending. */
  evaluations: DecisionEvaluation[];
  forecast: Forecast | null;
}

export function useRecommendations(
  draft: Draft,
  enabled: boolean,
): RecommendationData {
  const [data, setData] = useState<RecommendationData>({
    status: "idle",
    evaluations: [],
    forecast: null,
  });
  const runIdRef = useRef(0);
  const profile = useDraftProfile();

  const pick = draft.currentOverallPick;
  // Revision key: every mutation (pick OR undo) changes history length, so
  // undoing back to the same overall pick still recomputes — the pick
  // number alone does NOT uniquely identify the draft state.
  const revision = `${pick}:${draft.draftHistory.length}`;
  useEffect(() => {
    if (!enabled || draft.draftComplete) {
      setData({ status: "idle", evaluations: [], forecast: null });
      return;
    }
    const runId = ++runIdRef.current;
    setData((prev) => ({ ...prev, status: "loading" }));
    let cancelled = false;
    (async () => {
      // Deterministic per state: re-renders never shuffle the recommendation.
      const forecast = await forecastNextPick(draft, FORECAST_SIMULATIONS, {
        seed: pick * 7919 + 17,
      });
      if (cancelled || runId !== runIdRef.current) return;
      // Strength slider drives ONLY the outer weight of the user
      // preference component; "off" fully ignores the profile.
      const config = {
        weights: {
          userPreference:
            PREFERENCE_STRENGTH_WEIGHTS[profile.preferenceStrength] ?? 0,
        },
      };
      const evaluations = combineDecisions(
        computeDecisionInputs(
          draft,
          draft.leagueSettings,
          forecast,
          config,
          profile,
        ),
        config,
      ).sort((a, b) => b.overallScore - a.overallScore);
      setData({ status: "ready", evaluations, forecast });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, revision, draft.draftComplete, profile.updatedAt]);

  return data;
}
