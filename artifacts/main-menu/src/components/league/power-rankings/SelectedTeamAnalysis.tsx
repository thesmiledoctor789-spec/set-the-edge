import React from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { PowerRankingTeam, PowerRankingConfiguration } from "@workspace/api-client-react";
import { TeamComponentBreakdown } from "./TeamComponentBreakdown";

export function SelectedTeamAnalysis({ team, isReady, isPartial, configuration }: { team: PowerRankingTeam, isReady: boolean, isPartial: boolean, configuration: PowerRankingConfiguration }) {
  const formatScore = (val: number | null | undefined) => val == null ? "—" : val.toFixed(1);

  return (
    <Card className="border border-primary/20 bg-card shadow-sm mt-6 mb-6 overflow-hidden relative">
      <div className="absolute top-0 left-0 w-1 h-full bg-primary" />
      <CardHeader className="pb-4 pt-5 pl-7">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <CardDescription className="font-bold text-primary tracking-widest text-[10px] uppercase mb-1">Your Team Analysis</CardDescription>
            <CardTitle className="text-xl font-display">Why You're Ranked Here</CardTitle>
            <p className="text-sm text-muted-foreground mt-1">{team.teamName}</p>
          </div>
          {(isReady && !isPartial && team.rank != null) && (
            <div className="sm:text-right">
              <div className="text-4xl font-display font-black text-foreground">#{team.rank}</div>
              <div className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mt-1">{formatScore(team.powerScore)} Power Score</div>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="pl-7 pb-6 pr-7">
        <div className="text-sm bg-muted/20 rounded-lg p-5 border border-border/50">
          <TeamComponentBreakdown team={team} configuration={configuration} isPartial={isPartial} />
        </div>
      </CardContent>
    </Card>
  );
}
