import React from "react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Info } from "lucide-react";
import { PowerRankingConfiguration } from "@workspace/api-client-react";

export function MethodologyPanel({ configuration }: { configuration: PowerRankingConfiguration }) {
  const w = configuration?.weights || {
    startingRosterValue: 35,
    record: 20,
    pointsFor: 15,
    strengthOfSchedule: 15,
    pointsAgainst: 10,
    benchValue: 5,
  };

  const formatWeight = (val: number) => {
    if (val <= 1) return (val * 100).toFixed(0);
    return val.toFixed(0);
  };

  return (
    <Card className="bg-muted/30 border-muted shadow-none">
      <CardHeader className="pb-3 border-b border-border/50">
        <CardTitle className="text-base flex items-center gap-2 font-display">
          <Info className="h-4 w-4 text-primary" /> Power Rankings Methodology
        </CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground space-y-5 pt-4">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-y-3 gap-x-6">
          <div className="flex justify-between border-b border-border/50 pb-1.5">
            <span className="font-medium">Starters</span> <span className="font-mono font-bold text-foreground">{formatWeight(w.startingRosterValue)}%</span>
          </div>
          <div className="flex justify-between border-b border-border/50 pb-1.5">
            <span className="font-medium">Record</span> <span className="font-mono font-bold text-foreground">{formatWeight(w.record)}%</span>
          </div>
          <div className="flex justify-between border-b border-border/50 pb-1.5">
            <span className="font-medium">Points For</span> <span className="font-mono font-bold text-foreground">{formatWeight(w.pointsFor)}%</span>
          </div>
          <div className="flex justify-between border-b border-border/50 pb-1.5">
            <span className="font-medium">SoS</span> <span className="font-mono font-bold text-foreground">{formatWeight(w.strengthOfSchedule)}%</span>
          </div>
          <div className="flex justify-between border-b border-border/50 pb-1.5">
            <span className="font-medium">Points Against</span> <span className="font-mono font-bold text-foreground">{formatWeight(w.pointsAgainst)}%</span>
          </div>
          <div className="flex justify-between border-b border-border/50 pb-1.5">
            <span className="font-medium">Bench</span> <span className="font-mono font-bold text-foreground">{formatWeight(w.benchValue)}%</span>
          </div>
        </div>
        {configuration.sosDefinition && (
          <p className="text-xs leading-relaxed" data-testid="sos-methodology">
            {configuration.sosDefinition}
          </p>
        )}
        <ul className="list-disc pl-5 space-y-2 mt-4 text-[11px] leading-relaxed text-muted-foreground/90 uppercase tracking-wide font-medium">
          <li>Team Power Score is a deterministic DraftIQu calculation.</li>
          <li>Components are normalized min-max from 0 to 100 relative to the league (50 is not the average).</li>
          <li>Points Against is directionally inverted (lower points against = higher score).</li>
          <li>Starting roster value is based on the optimal legal lineup according to league settings.</li>
        </ul>
      </CardContent>
    </Card>
  );
}