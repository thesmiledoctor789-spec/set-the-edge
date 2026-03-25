import { useState } from "react";
import { useReactiveDraftPreview } from "@/hooks/use-draft-api";
import { DraftPreviewRequestNextPosition } from "@workspace/api-client-react/schemas";
import { formatPercentage, getPositionColorClass } from "@/lib/utils";
import { Eye, Binary, Target } from "lucide-react";

type StrategyWindow = {
  position: string;
  occurrence: number;
  idealRound: number;
  roundStart: number;
  roundEnd: number;
  label: string;
  priority: "now" | "soon" | "mid" | "late";
  note: string;
};

const POSITION_LABELS: Record<string, string> = {
  QB: "Quarterback",
  RB: "Running Back",
  WR: "Wide Receiver",
  TE: "Tight End",
};

const PRIORITY_STYLES: Record<string, string> = {
  now:  "bg-primary/15 border border-primary/40 text-primary font-bold",
  soon: "bg-yellow-500/10 border border-yellow-500/30 text-yellow-400 font-semibold",
  mid:  "bg-blue-500/10 border border-blue-500/30 text-blue-400 font-semibold",
  late: "bg-secondary border border-border/40 text-muted-foreground",
};

const PRIORITY_LABELS: Record<string, string> = {
  now: "NOW",
  soon: "SOON",
  mid: "MID",
  late: "LATE",
};

function groupWindowsByPosition(windows: StrategyWindow[]): Record<string, StrategyWindow[]> {
  const result: Record<string, StrategyWindow[]> = {};
  for (const w of windows) {
    if (!result[w.position]) result[w.position] = [];
    result[w.position].push(w);
  }
  return result;
}

const POS_ORDER = ["WR", "QB", "RB", "TE"];

export function ScenarioPreview() {
  const [selectedPos, setSelectedPos] = useState<DraftPreviewRequestNextPosition | null>(null);
  const { data, isLoading } = useReactiveDraftPreview(selectedPos);

  const positions: DraftPreviewRequestNextPosition[] = ["QB", "RB", "WR", "TE"];

  const rawWindows = (data as unknown as { strategyWindows?: StrategyWindow[] })?.strategyWindows ?? [];
  const grouped = groupWindowsByPosition(rawWindows);
  const positionsInPlan = POS_ORDER.filter(p => p in grouped);

  return (
    <div className="glass-panel rounded-2xl p-5 h-full flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-display font-semibold flex items-center gap-2">
          <Binary className="w-5 h-5 text-primary" /> Draft Preview
        </h3>
      </div>

      <div className="bg-background rounded-xl p-1 flex gap-1 mb-4 border border-border">
        {positions.map(pos => (
          <button
            key={pos}
            onClick={() => setSelectedPos(pos)}
            className={`flex-1 py-1.5 rounded-lg text-sm font-semibold transition-all ${
              selectedPos === pos
                ? `${getPositionColorClass(pos, true)} shadow-md`
                : "text-muted-foreground hover:bg-secondary hover:text-foreground"
            }`}
          >
            {pos}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto pr-1 relative min-h-[200px]">
        {!selectedPos ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-muted-foreground/60">
            <Eye className="w-12 h-12 mb-2 opacity-50" />
            <p className="text-sm text-center">
              Select a position above to preview the optimal strategy from this point.
            </p>
          </div>
        ) : isLoading ? (
          <div className="space-y-3 mt-2 animate-pulse">
            <div className="h-14 bg-secondary/50 rounded-xl"></div>
            <div className="h-4 w-3/4 bg-secondary rounded"></div>
            <div className="h-20 bg-secondary/50 rounded-xl"></div>
            <div className="h-20 bg-secondary/50 rounded-xl"></div>
          </div>
        ) : data ? (
          <div className="space-y-4 fade-in-up">
            <div className="flex items-start justify-between bg-primary/5 border border-primary/20 p-3 rounded-xl">
              <div>
                <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-1">Best Reachable AR</p>
                <p className="text-2xl font-display font-bold text-primary">{formatPercentage(data.projectedFinalAdvanceRate)}</p>
              </div>
              <div className="text-right">
                <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-1">Target Build</p>
                <div className="flex items-center gap-1 text-xs font-bold text-foreground justify-end flex-wrap">
                  <span className={getPositionColorClass("QB", false)}>{data.finalPositionCounts.QB} QB</span>
                  <span className="text-muted-foreground/40">·</span>
                  <span className={getPositionColorClass("RB", false)}>{data.finalPositionCounts.RB} RB</span>
                  <span className="text-muted-foreground/40">·</span>
                  <span className={getPositionColorClass("WR", false)}>{data.finalPositionCounts.WR} WR</span>
                  <span className="text-muted-foreground/40">·</span>
                  <span className={getPositionColorClass("TE", false)}>{data.finalPositionCounts.TE} TE</span>
                </div>
              </div>
            </div>

            <p className="text-sm text-foreground/80 leading-relaxed italic border-l-2 border-primary/50 pl-3">
              "{data.summary}"
            </p>

            {positionsInPlan.length > 0 ? (
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5" /> Round Targets
                </h4>
                <div className="space-y-2">
                  {positionsInPlan.map(pos => {
                    const picks = grouped[pos] ?? [];
                    return (
                      <div key={pos} className="bg-secondary/20 border border-border/50 rounded-xl p-3">
                        <div className="flex items-center gap-2 mb-2.5">
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${getPositionColorClass(pos, true)}`}>
                            {pos}
                          </span>
                          <span className="text-xs text-muted-foreground font-medium">{POSITION_LABELS[pos]}</span>
                        </div>
                        <div className="space-y-2 pl-1">
                          {picks.map((w, i) => (
                            <div key={i} className="flex items-start gap-2">
                              <div className={`text-[10px] px-2 py-0.5 rounded shrink-0 mt-0.5 ${PRIORITY_STYLES[w.priority]}`}>
                                {w.roundStart === w.roundEnd
                                  ? `R${w.roundStart}`
                                  : `R${w.roundStart}–${w.roundEnd}`}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-xs font-semibold text-foreground">{w.label}</span>
                                  <span className={`text-[9px] font-bold uppercase tracking-wider px-1 py-0.5 rounded ${
                                    w.priority === "now" ? "bg-primary/20 text-primary" :
                                    w.priority === "soon" ? "bg-yellow-500/20 text-yellow-400" :
                                    w.priority === "mid"  ? "bg-blue-500/20 text-blue-400" :
                                    "bg-secondary text-muted-foreground"
                                  }`}>
                                    {PRIORITY_LABELS[w.priority]}
                                  </span>
                                </div>
                                <p className="text-[11px] text-muted-foreground/80 mt-0.5 leading-snug">{w.note}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-2 mt-2">
                <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Suggested Path</h4>
                {data.idealRestOfDraft.slice(0, 8).map((pick, i) => (
                  <div key={i} className="flex items-center gap-3 bg-secondary/30 p-2 rounded-lg text-sm">
                    <div className="bg-background px-2 py-1 rounded text-xs font-mono text-muted-foreground font-semibold shrink-0">
                      R{pick.round}
                    </div>
                    <div className={`font-bold w-7 text-xs ${getPositionColorClass(pick.position, false)}`}>
                      {pick.position}
                    </div>
                    <div className="text-muted-foreground text-xs truncate">{pick.reason}</div>
                  </div>
                ))}
                {data.idealRestOfDraft.length > 8 && (
                  <p className="text-xs text-muted-foreground text-center pt-1">
                    +{data.idealRestOfDraft.length - 8} more rounds in plan
                  </p>
                )}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
