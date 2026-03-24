import { useReactiveAdvanceRates } from "@/hooks/use-draft-api";
import { getPositionColorClass } from "@/lib/utils";
import { Sparkles, Target, AlertTriangle, CheckCircle2 } from "lucide-react";

export function RecommendationHighlight() {
  const { data, isLoading, isError } = useReactiveAdvanceRates();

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

  const { recommendedPosition, recommendation, confidence, insights } = data;
  
  const confidenceColor = 
    confidence === 'high' ? 'text-success bg-success/10 border-success/20' :
    confidence === 'medium' ? 'text-warning bg-warning/10 border-warning/20' :
    'text-muted-foreground bg-secondary border-border';

  return (
    <div className={`rounded-2xl p-1 bg-gradient-to-b from-${getPositionColorClass(recommendedPosition, false).replace('text-', '')}/50 to-transparent`}>
      <div className="glass-panel rounded-[14px] p-6 h-full relative overflow-hidden">
        {/* Background glow matching recommended position */}
        <div className={`absolute -right-10 -top-10 w-40 h-40 rounded-full blur-3xl opacity-20 ${getPositionColorClass(recommendedPosition, true)}`}></div>

        <div className="flex items-start justify-between mb-6 relative z-10">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Sparkles className="w-5 h-5 text-accent" />
              <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-widest">Next Pick Target</h2>
            </div>
            <div className="flex items-center gap-3 mt-2">
              <span className={`text-5xl font-display font-black tracking-tighter ${getPositionColorClass(recommendedPosition, false)}`}>
                {recommendedPosition}
              </span>
              <span className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${confidenceColor} uppercase tracking-wide`}>
                {confidence} Confidence
              </span>
            </div>
          </div>
          <div className={`w-16 h-16 rounded-2xl flex items-center justify-center shadow-lg ${getPositionColorClass(recommendedPosition, true)}`}>
            <Target className="w-8 h-8" />
          </div>
        </div>

        <div className="space-y-4 relative z-10">
          <p className="text-lg text-foreground font-medium leading-relaxed">
            {recommendation}
          </p>

          <div className="bg-background/50 rounded-xl p-4 border border-border/50">
            <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-3">Key Insights</h4>
            <ul className="space-y-2">
              {insights.map((insight, idx) => (
                <li key={idx} className="flex items-start gap-2 text-sm text-foreground/80">
                  <CheckCircle2 className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                  <span>{insight}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
