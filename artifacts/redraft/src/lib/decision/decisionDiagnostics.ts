// DecisionEngine v0.1 — diagnostics for tuning in the Decision Lab.
import type { DecisionEvaluation } from "./decisionModels";
import { DECISION_COMPONENT_LABELS } from "./decisionConfig";

export interface DecisionComponentDiagnostic {
  key: string;
  label: string;
  weight: number;
  avgScore: number;
  avgContribution: number;
  /** Share of the average overall score (0–100). */
  contributionPct: number;
}

export interface DecisionDiagnostics {
  players: number;
  avgOverallScore: number;
  components: DecisionComponentDiagnostic[];
  /** Histogram of overall scores (fixed-width bins). */
  scoreDistribution: { bin: string; from: number; count: number }[];
  highestWeightedFactor: DecisionComponentDiagnostic | null;
  lowestWeightedFactor: DecisionComponentDiagnostic | null;
}

export function buildDecisionDiagnostics(
  evaluations: readonly DecisionEvaluation[],
): DecisionDiagnostics {
  const n = evaluations.length;
  if (n === 0) {
    return {
      players: 0,
      avgOverallScore: 0,
      components: [],
      scoreDistribution: [],
      highestWeightedFactor: null,
      lowestWeightedFactor: null,
    };
  }

  const sums = new Map<string, { score: number; contribution: number; weight: number }>();
  let overallSum = 0;
  for (const e of evaluations) {
    overallSum += e.overallScore;
    for (const c of e.components) {
      const s = sums.get(c.key) ?? { score: 0, contribution: 0, weight: c.weight };
      s.score += c.score;
      s.contribution += c.contribution;
      sums.set(c.key, s);
    }
  }
  const avgOverallScore = overallSum / n;
  const components: DecisionComponentDiagnostic[] = [...sums.entries()].map(
    ([key, s]) => ({
      key,
      label: DECISION_COMPONENT_LABELS[key] ?? key,
      weight: s.weight,
      avgScore: s.score / n,
      avgContribution: s.contribution / n,
      contributionPct:
        avgOverallScore > 0 ? ((s.contribution / n) / avgOverallScore) * 100 : 0,
    }),
  );

  // Score distribution over fixed-width bins.
  const scores = evaluations.map((e) => e.overallScore);
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const bins = 12;
  const width = max > min ? (max - min) / bins : 1;
  const counts = new Array(bins).fill(0);
  for (const s of scores) {
    const i = Math.min(bins - 1, Math.floor((s - min) / width));
    counts[i]++;
  }
  const scoreDistribution = counts.map((count, i) => ({
    bin: `${(min + i * width).toFixed(2)}`,
    from: min + i * width,
    count,
  }));

  const active = components.filter((c) => c.weight !== 0);
  const byContribution = [...active].sort(
    (a, b) => b.avgContribution - a.avgContribution,
  );
  return {
    players: n,
    avgOverallScore,
    components,
    scoreDistribution,
    highestWeightedFactor: byContribution[0] ?? null,
    lowestWeightedFactor: byContribution[byContribution.length - 1] ?? null,
  };
}
