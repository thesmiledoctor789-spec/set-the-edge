import { useState } from "react";
import { useReactiveDraftPreview } from "@/hooks/use-draft-api";
import { DraftPreviewRequestNextPosition } from "@workspace/api-client-react/schemas";
import { formatPercentage, getPositionColorClass } from "@/lib/utils";
import { Eye, ChevronRight, Binary } from "lucide-react";

export function ScenarioPreview() {
  const [selectedPos, setSelectedPos] = useState<DraftPreviewRequestNextPosition | null>(null);
  const { data, isLoading } = useReactiveDraftPreview(selectedPos);

  const positions: DraftPreviewRequestNextPosition[] = ["QB", "RB", "WR", "TE"];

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
                : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
            }`}
          >
            {pos}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto pr-2 relative min-h-[200px]">
        {!selectedPos ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-muted-foreground/60">
            <Eye className="w-12 h-12 mb-2 opacity-50" />
            <p className="text-sm">Select a position above to preview the ideal rest of draft.</p>
          </div>
        ) : isLoading ? (
          <div className="space-y-3 mt-2 animate-pulse">
             <div className="h-4 w-3/4 bg-secondary rounded"></div>
             <div className="h-20 bg-secondary/50 rounded-xl"></div>
             <div className="h-10 bg-secondary/50 rounded-xl"></div>
          </div>
        ) : data ? (
          <div className="space-y-4 fade-in-up">
            <div className="flex items-start justify-between bg-primary/5 border border-primary/20 p-3 rounded-xl">
              <div>
                <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-1">Projected Final AR</p>
                <p className="text-2xl font-display font-bold text-primary">{formatPercentage(data.projectedFinalAdvanceRate)}</p>
              </div>
              <div className="text-right">
                <p className="text-xs text-muted-foreground font-semibold uppercase tracking-wider mb-1">Final Build</p>
                <div className="flex gap-1.5 text-xs font-bold text-foreground">
                  <span>{data.finalPositionCounts.QB}Q</span>-
                  <span>{data.finalPositionCounts.RB}R</span>-
                  <span>{data.finalPositionCounts.WR}W</span>-
                  <span>{data.finalPositionCounts.TE}T</span>
                </div>
              </div>
            </div>

            <p className="text-sm text-foreground/80 leading-relaxed italic border-l-2 border-primary/50 pl-3">
              "{data.summary}"
            </p>

            <div className="space-y-2 mt-4">
              <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Suggested Path</h4>
              {data.idealRestOfDraft.map((pick, i) => (
                <div key={i} className="flex items-center gap-3 bg-secondary/30 p-2 rounded-lg text-sm">
                  <div className="bg-background px-2 py-1 rounded text-xs font-mono text-muted-foreground font-semibold shrink-0">
                    R{pick.round}
                  </div>
                  <ChevronRight className="w-3 h-3 text-muted-foreground/50 shrink-0" />
                  <div className={`font-bold w-6 ${getPositionColorClass(pick.position, false)}`}>
                    {pick.position}
                  </div>
                  <div className="text-muted-foreground truncate">{pick.reason}</div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
