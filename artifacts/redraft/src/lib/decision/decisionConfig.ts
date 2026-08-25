// DecisionEngine v0.1 — tunable configuration.
//
// Weights are an open map keyed by component: adding a future component
// (scarcity, tierBreak, replacementValue, byeWeek, risk, ...) means adding
// a scorer and a weight entry — no interface changes. Changing weights is a
// pure recomputation: no simulations need to re-run.
import type { DecisionComponentKey } from "./decisionModels";

export interface DecisionConfig {
  weights: Record<DecisionComponentKey, number>;
  /**
   * Roster Fit = a weighted mix of the MarketBehaviorEngine's own
   * component outputs for the user's team. Tunable — the Decision Engine
   * adds no roster policy of its own.
   */
  rosterFitMix: { starter: number; flex: number; need: number; balance: number; timing: number };
  /**
   * How strongly roster fit must be backed by actual lineup value over the
   * user's future replacement. 0 preserves pure construction fit; 1 fully
   * applies the opportunity-quality guard.
   */
  rosterFitOpportunityGuard: number;
  /** Market Pressure = blend of forecast earliness and opponent demand. */
  marketPressureMix: { earliness: number; demand: number };
  /** User Preference = configurable blend of the profile's signals. */
  userPreferenceMix: {
    rank: number;
    tier: number;
    favorite: number;
    fade: number;
  };
}

/** Partial override shape accepted everywhere a config can be passed —
 *  individual weights may be omitted (they merge over the defaults). */
export type DecisionConfigInput = Omit<Partial<DecisionConfig>, "weights"> & {
  weights?: Partial<Record<DecisionComponentKey, number>>;
};

export const defaultDecisionConfig: DecisionConfig = {
  weights: {
    value: 1.0,
    forecast: 0.6,
    rosterFit: 0.8,
    marketPressure: 0.4,
    // Driven by the User Preference Strength slider (off = 0); see
    // PREFERENCE_STRENGTH_WEIGHTS. Preferences influence recommendations —
    // they never override the engine (except "absolute" by sheer weight).
    userPreference: 0,
    // Reserved for future components (not implemented yet):
    scarcity: 0,
    tierBreak: 0,
    replacementValue: 0,
    byeWeek: 0,
    risk: 0,
  },
  rosterFitMix: { starter: 0.4, flex: 0.2, need: 0.2, balance: 0.2, timing: 0.4 },
  rosterFitOpportunityGuard: 0,
  marketPressureMix: { earliness: 0.7, demand: 0.3 },
  userPreferenceMix: { rank: 0.5, tier: 0.15, favorite: 0.2, fade: 0.15 },
};

/**
 * Outer weight applied to the User Preference component per strength
 * setting. For scale: value carries weight 1.0 — "light" only breaks close
 * decisions, "absolute" dwarfs every objective component (a personalized
 * cheat sheet) without ever replacing the engine's math.
 */
export const PREFERENCE_STRENGTH_WEIGHTS: Record<string, number> = {
  off: 0,
  light: 0.35,
  balanced: 0.9,
  strong: 1.8,
  absolute: 6,
};

export const DECISION_COMPONENT_LABELS: Record<string, string> = {
  value: "Player Value",
  forecast: "Forecast Urgency",
  rosterFit: "Roster Fit",
  marketPressure: "Market Pressure",
  userPreference: "Your Preferences",
  scarcity: "Scarcity",
  tierBreak: "Tier Break",
  replacementValue: "Replacement Value",
  byeWeek: "Bye Week",
  risk: "Risk",
};
