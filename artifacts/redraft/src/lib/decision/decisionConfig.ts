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
  /** Market Pressure = blend of forecast earliness and opponent demand. */
  marketPressureMix: { earliness: number; demand: number };
}

export const defaultDecisionConfig: DecisionConfig = {
  weights: {
    value: 1.0,
    forecast: 0.6,
    rosterFit: 0.8,
    marketPressure: 0.4,
    // Reserved for future components (not implemented yet):
    scarcity: 0,
    tierBreak: 0,
    replacementValue: 0,
    byeWeek: 0,
    risk: 0,
  },
  rosterFitMix: { starter: 0.4, flex: 0.2, need: 0.2, balance: 0.2, timing: 0.4 },
  marketPressureMix: { earliness: 0.7, demand: 0.3 },
};

export const DECISION_COMPONENT_LABELS: Record<string, string> = {
  value: "Player Value",
  forecast: "Forecast Urgency",
  rosterFit: "Roster Fit",
  marketPressure: "Market Pressure",
  scarcity: "Scarcity",
  tierBreak: "Tier Break",
  replacementValue: "Replacement Value",
  byeWeek: "Bye Week",
  risk: "Risk",
};
