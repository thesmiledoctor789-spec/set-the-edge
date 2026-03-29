import { useFilterTopBuilds } from "@/hooks/use-draft-api";
import { getPositionColorClass } from "@/lib/utils";
import { TrendingUp } from "lucide-react";

const TRUE_BASELINE = 16.67;

export function ScenarioPreview() {
  const { data, isLoading } = useFilterTopBuilds();

  const comps = data?.topCompositions ?? [];
  const populationSize = data?.populationSize ?? 0;

  return (
    <div className="glass-panel rounded-2xl p-5 h-full flex flex-col">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-display font-semibold flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-primary" /> Top Reachable Builds
        </h3>
        {populationSize > 0 && (
          <span className="text-[10px] text-muted-foreground/60 font-medium">
            {populationSize.toLocaleString()} teams
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-3 animate-pulse flex-1">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="h-16 bg-secondary/50 rounded-xl" />
          ))}
        </div>
      ) : comps.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-muted-foreground/60 text-sm text-center">
          Log your first pick to see projected builds.
        </div>
      ) : (
        <div className="space-y-3 flex-1">
          {comps.map((comp, i) => {
            const isAbove = comp.advanceRate >= TRUE_BASELINE;
            return (
              <div
                key={comp.build}
                className={`rounded-xl border px-4 py-3 flex items-center justify-between ${
                  i === 0
                    ? "border-primary/30 bg-primary/5"
                    : "border-border/40 bg-secondary/20"
                }`}
              >
                <div className="flex items-center gap-3">
                  {i === 0 && (
                    <span className="text-[10px] font-bold bg-primary/20 text-primary px-2 py-0.5 rounded-full uppercase tracking-wide">
                      Best
                    </span>
                  )}
                  <div>
                    <p className={`text-sm font-bold font-mono ${i === 0 ? "text-primary" : "text-foreground"}`}>
                      {comp.build}
                    </p>
                    <div className="flex items-center gap-2 mt-0.5">
                      {(["QB", "RB", "WR", "TE"] as const).map(pos => (
                        <span key={pos} className={`text-[10px] font-bold ${getPositionColorClass(pos, false)}`}>
                          {comp[pos]} {pos}
                        </span>
                      ))}
                    </div>
                    {comp.teams > 0 && (
                      <p className="text-[10px] text-muted-foreground/50 mt-0.5">
                        {comp.teams.toLocaleString()} teams
                      </p>
                    )}
                  </div>
                </div>
                <div className="text-right">
                  <p className={`text-xl font-display font-bold ${isAbove ? "text-success" : "text-foreground"}`}>
                    {comp.advanceRate.toFixed(1)}%
                  </p>
                  <p className="text-[10px] text-muted-foreground">Filtered AR</p>
                </div>
              </div>
            );
          })}
          <p className="text-[10px] text-muted-foreground/50 pt-1 text-right">
            Baseline {TRUE_BASELINE.toFixed(2)}% · min 200 teams · BBM II–V
          </p>
        </div>
      )}
    </div>
  );
}
