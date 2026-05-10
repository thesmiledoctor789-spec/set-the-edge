import { useFilterPositionOptions } from "@/hooks/use-draft-api";
import { formatPercentage, getPositionColorClass } from "@/lib/utils";
import { ArrowUpRight, ArrowDownRight, Minus } from "lucide-react";
import type { FilterPositionOption } from "@/hooks/use-draft-api";

function getLabelColor(label: string): string {
  if (label === "Best")    return "bg-success/10 text-success border-success/30";
  if (label === "Good")    return "bg-primary/10 text-primary border-primary/30";
  if (label === "Neutral") return "bg-secondary text-secondary-foreground border-border";
  if (label === "Caution") return "bg-yellow-500/10 text-yellow-400 border-yellow-500/30";
  if (label === "Avoid")   return "bg-destructive/10 text-destructive border-destructive/30";
  return "bg-secondary text-secondary-foreground border-border";
}

export function PositionOptionsTab() {
  const { data, isLoading } = useFilterPositionOptions();

  if (isLoading) {
    return (
      <div className="glass-panel rounded-2xl p-5 h-full animate-pulse">
        <div className="h-6 w-40 bg-secondary rounded mb-6"></div>
        <div className="space-y-4">
          {[1,2,3,4].map(i => <div key={i} className="h-16 bg-secondary/50 rounded-xl"></div>)}
        </div>
      </div>
    );
  }

  if (!data?.options) return null;

  const labelPriority: Record<string, number> = { Best: 0, Good: 1, Neutral: 2, Caution: 3, Avoid: 4 };
  const sortedOptions = [...data.options].sort((a: FilterPositionOption, b: FilterPositionOption) => {
    const pa = labelPriority[a.label] ?? 5;
    const pb = labelPriority[b.label] ?? 5;
    if (pa !== pb) return pa - pb;
    return b.delta - a.delta;
  });

  const populationSize = data.populationSize ?? 0;

  return (
    <div className="glass-panel rounded-2xl p-5 h-full flex flex-col">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-lg font-display font-semibold">Your Options This Pick</h3>
        <span className="text-xs font-medium text-muted-foreground">Your odds: {formatPercentage(data.currentAdvanceRate)}</span>
      </div>

      <div className="space-y-3 flex-1">
        {sortedOptions.map((opt: FilterPositionOption) => {
          const isPositive = opt.delta > 0;
          const isNeutral  = opt.delta === 0;
          const isNegative = opt.delta < 0;

          return (
            <div key={opt.position} className="bg-background rounded-xl p-3 border border-border flex items-center gap-3 transition-colors hover:border-primary/50">
              <div className={`w-12 h-12 rounded-lg flex items-center justify-center font-display font-bold text-lg shrink-0 shadow-inner ${getPositionColorClass(opt.position, true)}`}>
                {opt.position}
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded border uppercase tracking-wider ${getLabelColor(opt.label)}`}>
                    {opt.label}
                  </span>
                  <span className="text-sm font-semibold">{formatPercentage(opt.advanceRateIfTaken)} playoff odds</span>
                </div>
                <p className="text-xs text-muted-foreground truncate">{opt.reason}</p>
              </div>

              <div className={`flex flex-col items-end shrink-0 pl-2 border-l border-border/50 ${
                isPositive ? 'text-success' : isNegative ? 'text-destructive' : 'text-muted-foreground'
              }`}>
                <div className="flex items-center font-bold text-sm">
                  {isPositive && <ArrowUpRight className="w-3 h-3 mr-0.5" />}
                  {isNegative && <ArrowDownRight className="w-3 h-3 mr-0.5" />}
                  {isNeutral  && <Minus className="w-3 h-3 mr-0.5" />}
                  {isPositive ? '+' : ''}{formatPercentage(opt.delta)}
                </div>
                <span className="text-[10px] uppercase font-semibold opacity-70">vs avg</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 pt-3 border-t border-border/50 flex items-center justify-between gap-2">
        {populationSize > 0 && (
          <p className="text-[10px] text-muted-foreground/60">
            {populationSize.toLocaleString()} similar teams
          </p>
        )}
        <p className="text-[10px] text-muted-foreground/50 text-right flex-1">
          Based on 1.96M historical BBM drafts · avg 16.7%
        </p>
      </div>
    </div>
  );
}
