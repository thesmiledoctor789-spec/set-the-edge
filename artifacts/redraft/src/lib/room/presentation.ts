// Presentation-layer helpers for the draft room. PURE DISPLAY MATH over
// existing Decision Engine outputs — nothing here computes, reweights, or
// alters a recommendation.
import type {
  DecisionEvaluation,
  DecisionFactor,
  LineupValueRole,
} from "@/lib/decision/decisionModels";

// ── Confidence categories ──────────────────────────────────────────────────────
// How clearly the top evaluation separates from the runner-up, normalized
// by the pool's score spread (same margin math the panel always used),
// bucketed into plain-language categories instead of a percentage.

export type ConfidenceCategory =
  | "Very High"
  | "High"
  | "Moderate"
  | "Low"
  | "Close Decision";

export function confidenceMargin(evaluations: DecisionEvaluation[]): number {
  if (evaluations.length < 2) return 1;
  const scores = evaluations.map((e) => e.overallScore);
  const spread = scores[0] - scores[scores.length - 1];
  // No separation at all — the most truthful reading is a toss-up.
  if (spread <= 0) return 0;
  const margin = scores[0] - scores[1];
  return Math.min(1, Math.max(0.05, (margin / spread) * 6));
}

export function confidenceCategory(margin: number): ConfidenceCategory {
  if (margin >= 0.8) return "Very High";
  if (margin >= 0.55) return "High";
  if (margin >= 0.35) return "Moderate";
  if (margin >= 0.18) return "Low";
  return "Close Decision";
}

export const CONFIDENCE_TONES: Record<ConfidenceCategory, string> = {
  "Very High": "text-success border-success/40 bg-success/10",
  High: "text-success border-success/40 bg-success/10",
  Moderate: "text-foreground border-border bg-secondary/40",
  Low: "text-muted-foreground border-border bg-secondary/40",
  "Close Decision": "text-primary border-primary/40 bg-primary/10",
};

// ── Reason labels ──────────────────────────────────────────────────────────────
// Static lookup from structured engine factors to display strings — the UI
// never generates explanations; direction + component come straight from
// the Decision Engine's explanation object.

const FACTOR_LABELS: Record<string, { positive: string; negative: string }> = {
  value: {
    positive: "Elite remaining player value",
    negative: "Similar value likely available later",
  },
  forecast: {
    positive: "Unlikely to reach your next pick",
    negative: "Likely still available at your next pick",
  },
  rosterFit: {
    positive: "Excellent roster fit",
    negative: "Position already well covered",
  },
  marketPressure: {
    positive: "Heavy market demand right now",
    negative: "Little market pressure on this player",
  },
  userPreference: {
    positive: "Ranked higher in your personal rankings",
    negative: "Your rankings are lower on this player",
  },
};

export function factorLabel(factor: DecisionFactor): string {
  const lineupRole = factor.data.lineupRole as LineupValueRole | undefined;
  const marginalValue =
    typeof factor.data.marginalValue === "number"
      ? factor.data.marginalValue
      : undefined;
  const displacedPlayerName =
    typeof factor.data.displacedPlayerName === "string" &&
    factor.data.displacedPlayerName.length > 0
      ? factor.data.displacedPlayerName
      : undefined;

  if (factor.component === "value") {
    if (marginalValue != null && marginalValue <= 0) {
      return "Limited immediate value behind your current starters";
    }
    if (lineupRole === "upgrade") {
      return displacedPlayerName
        ? `Upgrades ${displacedPlayerName} in your starting lineup`
        : "Upgrades your current starting lineup";
    }
    if (lineupRole === "starter") {
      return "Adds value above your starter replacement";
    }
    if (lineupRole === "flex") {
      return "Adds value above your best FLEX replacement";
    }
    if (lineupRole === "superflex") {
      return "Adds value above your best superflex replacement";
    }
  }

  if (factor.component === "rosterFit") {
    const rosterFitKind = factor.data.rosterFitKind;
    if (rosterFitKind === "starter") return "Fills a starting need";
    if (rosterFitKind === "flex") return "Adds FLEX-starting value";
    if (rosterFitKind === "depth") {
      return factor.direction === "positive"
        ? "Adds useful roster depth"
        : "Mostly depth behind your current starters";
    }
  }

  const entry = FACTOR_LABELS[factor.component];
  if (!entry) return factor.component;
  return factor.direction === "positive" ? entry.positive : entry.negative;
}

export function lineupRoleLabel(
  role: LineupValueRole | undefined,
  displacedPlayerName?: string,
): string {
  switch (role) {
    case "starter":
      return "Fills an open starting slot";
    case "flex":
      return "Competes for an open FLEX slot";
    case "superflex":
      return "Fills an open superflex slot";
    case "upgrade":
      return displacedPlayerName
        ? `Upgrades ${displacedPlayerName}`
        : "Upgrades your current starter";
    case "depth":
    default:
      return "Adds depth behind your current starters";
  }
}

/** The three most important reasons for an evaluation: positive factors by
 *  magnitude first, then the strongest caveat if fewer than three. */
export function topReasons(e: DecisionEvaluation): DecisionFactor[] {
  const positives = [...e.explanation.topPositiveFactors].sort(
    (a, b) => b.magnitude - a.magnitude,
  );
  const negatives = [...e.explanation.topNegativeFactors].sort(
    (a, b) => b.magnitude - a.magnitude,
  );
  return [...positives, ...negatives].slice(0, 3);
}

// ── "Why isn't this the recommendation?" ───────────────────────────────────────
// Structured comparison of a candidate's existing evaluation against the
// current top evaluation. Reads Decision Engine outputs only.

export interface WhyNotReason {
  key: string;
  text: string;
}

export function whyNotRecommended(
  candidate: DecisionEvaluation,
  top: DecisionEvaluation,
): WhyNotReason[] {
  if (candidate.playerId === top.playerId) return [];

  // Genuinely close overall? Say so — and say nothing stronger.
  const gap = top.overallScore - candidate.overallScore;
  const CLOSE_GAP = 0.05;
  if (gap <= CLOSE_GAP) {
    return [
      {
        key: "overall",
        text: `Very close decision. ${top.name} scores slightly higher overall.`,
      },
    ];
  }

  // Rank the WEIGHTED component contribution deltas (top − candidate):
  // the components where the top pick actually earns its edge.
  const contribution = (e: DecisionEvaluation, key: string) =>
    e.components.find((c) => c.key === key)?.contribution ?? 0;
  const keys = new Set(
    [...top.components, ...candidate.components]
      .filter((c) => c.weight !== 0)
      .map((c) => c.key),
  );
  const deltas = [...keys]
    .map((key) => ({ key, delta: contribution(top, key) - contribution(candidate, key) }))
    .filter((d) => d.delta > 0.01)
    .sort((a, b) => b.delta - a.delta);

  const reasons: WhyNotReason[] = [];
  for (const { key } of deltas) {
    switch (key) {
      case "forecast":
        reasons.push(
          candidate.inputs.chanceAvailable >= 0.5
            ? {
                key: "availability",
                text: `Likely available at your next pick (${Math.round(candidate.inputs.chanceAvailable * 100)}% chance).`,
              }
            : {
                key: "availability",
                text: `${top.name} is at greater risk of being taken first.`,
              },
        );
        break;
      case "rosterFit":
        reasons.push(
          candidate.inputs.rosterFitKind === "depth"
            ? {
                key: "position-strength",
                text: "Mostly depth behind your current starters.",
              }
            : candidate.inputs.rosterFitKind === "flex"
              ? { key: "roster-fit", text: "Lower FLEX opportunity right now." }
              : { key: "roster-fit", text: "Lower starting-lineup fit." },
        );
        break;
      case "value":
        reasons.push({
          key: "value",
          text:
            (candidate.inputs.marginalValue ?? 0) <= 0
              ? "Would not improve your current starting lineup right now."
              : `${top.name} adds more value over your best usable replacement.`,
        });
        break;
      case "marketPressure":
        reasons.push({
          key: "market-pressure",
          text: `Market pressure favors ${top.name} right now.`,
        });
        break;
      case "userPreference":
        reasons.push({
          key: "preference",
          text: "Your personal rankings favor other players.",
        });
        break;
      default:
        break;
    }
    if (reasons.length === 3) break;
  }

  if (reasons.length === 0) {
    reasons.push({
      key: "overall",
      text: `${top.name} scores higher across the combined factors.`,
    });
  }
  return reasons;
}
