import { useFilterPositionOptions } from "@/hooks/use-draft-api";
import { getPositionColorClass } from "@/lib/utils";
import { Target, AlertTriangle } from "lucide-react";
import type { FilterPositionOption } from "@/hooks/use-draft-api";

function buildRecommendationText(
  bestOption: FilterPositionOption | undefined,
  populationSize: number,
): string {
  if (!bestOption) return "Log picks to see recommendations.";
  const pop = populationSize > 0
    ? `Based on ${populationSize.toLocaleString()} historical teams`
    : "Based on historical BBM data";
  const rate = bestOption.advanceRateIfTaken.toFixed(1);
  const delta = bestOption.delta;
  if (delta > 0) {
    return `${pop} — ${bestOption.position} here advances at ${rate}%, +${delta.toFixed(1)}% above baseline.`;
  } else if (delta < 0) {
    return `${pop} — ${bestOption.position} here advances at ${rate}%, ${delta.toFixed(1)}% below baseline.`;
  }
  return `${pop} — ${bestOption.position} here advances at ${rate}%, matching the 16.7% baseline.`;
}

export function RecommendationHighlight() {
  const { data, isLoading, isError } = useFilterPositionOptions();

  if (isLoading) {
    return (
      <div className="glass-panel rounded-2xl p-6 h-64 flex flex-col items-center justify-center space-y-4">
        <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin"></div>
        <p className="text-muted-foreground animate-pulse">Running scenarios...</p>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="glass-panel rounded-2xl p-6 h-64 flex flex-col items-center justify-center space-y-2 border-destructive/20 bg-destructive/5">
        <AlertTriangle className="w-10 h-10 text-destructive mb-2" />
        <h3 className="font-semibold text-foreground">Analysis Unavailable</h3>
        <p className="text-sm text-muted-foreground text-center">We couldn't generate a recommendation for this roster state.</p>
      </div>
    );
  }

  const { options, populationSize } = data;

  // Deterministically select the recommended position: highest advanceRateIfTaken among
  // non-Avoid options. "Best" label from backend is a hint, but rate is the source of truth.
  const LABEL_PRIORITY: Record<string, number> = { Best: 0, Neutral: 1, Good: 1, Caution: 2, Avoid: 99 };
  const eligibleOptions = options
    .filter(o => o.label !== "Avoid")
    .sort((a, b) => {
      const pa = LABEL_PRIORITY[a.label] ?? 5;
      const pb = LABEL_PRIORITY[b.label] ?? 5;
      if (pa !== pb) return pa - pb;
      return b.advanceRateIfTaken - a.advanceRateIfTaken;
    });
  const bestOption = eligibleOptions[0] ?? options.sort((a, b) => b.advanceRateIfTaken - a.advanceRateIfTaken)[0];

  const recommendedPosition = bestOption?.position ?? "WR";
  const recommendation = buildRecommendationText(bestOption, populationSize);

  return (
    <div className={`rounded-2xl p-1 bg-gradient-to-b from-${getPositionColorClass(recommendedPosition, false).replace('text-', '')}/50 to-transparent`}>
      <div className="glass-panel rounded-[14px] p-6 h-full relative overflow-hidden">
        <div className={`absolute -right-10 -top-10 w-40 h-40 rounded-full blur-3xl opacity-20 ${getPositionColorClass(recommendedPosition, true)}`}></div>

        <div className="flex items-start justify-between mb-5 relative z-10">
          <div>
            <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-widest mb-1">Next Pick Target</h2>
            <span className={`text-5xl font-display font-black tracking-tighter ${getPositionColorClass(recommendedPosition, false)}`}>
              {recommendedPosition}
            </span>
          </div>
          <div className={`w-16 h-16 rounded-2xl flex items-center justify-center shadow-lg ${getPositionColorClass(recommendedPosition, true)}`}>
            <Target className="w-8 h-8" />
          </div>
        </div>

        <div className="relative z-10">
          <p className="text-lg text-foreground font-medium leading-relaxed">
            {recommendation}
          </p>
        </div>
      </div>
    </div>
  );
}
