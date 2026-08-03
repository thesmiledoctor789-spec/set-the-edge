// EngineDiagnosticsService — aggregates MarketBehaviorEngine component
// scores across a study so the Validation Lab can show HOW the engine is
// making decisions (average component values and weighted contributions).
import type { PickRecord } from "./simulationAnalyticsService";
import {
  defaultMarketBehaviorConfig,
  type ComponentScores,
} from "@/lib/simulation/marketBehaviorEngine";

export interface ComponentDiagnostic {
  key: keyof ComponentScores;
  label: string;
  /** Average normalized (0–1) component score across all simulated picks. */
  avgScore: number;
  /** Weight applied by the engine's active config. */
  weight: number;
  /** Average weighted contribution to the total market score. */
  avgContribution: number;
  /** Share of the average total score this component contributes (0–100). */
  contributionPct: number;
}

export interface EngineDiagnostics {
  components: ComponentDiagnostic[];
  avgTotalScore: number;
  picks: number;
  /** Per-round average total score (index 0 = round 1). */
  avgTotalByRound: { round: number; avgTotal: number }[];
}

const COMPONENT_LABELS: Record<keyof ComponentScores, string> = {
  adpScore: "ADP Score",
  needScore: "Need Score",
  starterScore: "Starter Score",
  flexScore: "Flex Score",
  balanceScore: "Balance Score",
  qbTimingScore: "QB Timing Score",
  teTimingScore: "TE Timing Score",
  randomScore: "Random Score",
};

const COMPONENT_WEIGHTS: Record<keyof ComponentScores, number> = {
  adpScore: defaultMarketBehaviorConfig.adpWeight,
  needScore: defaultMarketBehaviorConfig.needWeight,
  starterScore: defaultMarketBehaviorConfig.starterWeight,
  flexScore: defaultMarketBehaviorConfig.flexWeight,
  balanceScore: defaultMarketBehaviorConfig.balanceWeight,
  qbTimingScore: defaultMarketBehaviorConfig.qbTimingWeight,
  teTimingScore: defaultMarketBehaviorConfig.teTimingWeight,
  randomScore: defaultMarketBehaviorConfig.randomWeight,
};

export function buildEngineDiagnostics(
  records: readonly PickRecord[],
): EngineDiagnostics {
  const keys = Object.keys(COMPONENT_LABELS) as (keyof ComponentScores)[];
  const sums: Record<string, number> = {};
  keys.forEach((k) => (sums[k] = 0));
  let totalSum = 0;
  const roundTotals = new Map<number, { sum: number; n: number }>();

  for (const r of records) {
    for (const k of keys) sums[k] += r.componentScores[k];
    totalSum += r.totalScore;
    const rt = roundTotals.get(r.round) ?? { sum: 0, n: 0 };
    rt.sum += r.totalScore;
    rt.n += 1;
    roundTotals.set(r.round, rt);
  }

  const n = Math.max(1, records.length);
  const avgTotalScore = totalSum / n;
  const components: ComponentDiagnostic[] = keys.map((k) => {
    const avgScore = sums[k] / n;
    const weight = COMPONENT_WEIGHTS[k];
    const avgContribution = avgScore * weight;
    return {
      key: k,
      label: COMPONENT_LABELS[k],
      avgScore,
      weight,
      avgContribution,
      contributionPct:
        avgTotalScore > 0 ? (avgContribution / avgTotalScore) * 100 : 0,
    };
  });

  const avgTotalByRound = [...roundTotals.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([round, { sum, n: rn }]) => ({ round, avgTotal: sum / rn }));

  return { components, avgTotalScore, picks: records.length, avgTotalByRound };
}
