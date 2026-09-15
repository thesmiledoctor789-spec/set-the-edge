import React from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { AlertCircle, Info, CheckCircle2 } from "lucide-react";
import { PowerRankingTeam } from "@workspace/api-client-react";

export function SelectedTeamAnalysis({ team, isReady, isPartial }: { team: PowerRankingTeam, isReady: boolean, isPartial: boolean }) {
  const c = team.components;
  const comps = [
     { name: "Starting Roster Market Value", score: c.startingRosterValue.normalized ?? -1 },
     { name: "Record", score: c.record.normalized ?? -1 },
     { name: "Points For", score: c.pointsFor.normalized ?? -1 },
     { name: "Strength of Schedule", score: c.strengthOfSchedule.normalized ?? -1 },
     { name: "Points Against", score: c.pointsAgainst.normalized ?? -1 },
     { name: "Bench Market Value", score: c.benchValue.normalized ?? -1 },
  ].filter(comp => comp.score >= 0).sort((a, b) => b.score - a.score);

  const formatScore = (val: number | null | undefined) => val == null ? "—" : val.toFixed(1);

  let strongest = null;
  let weakest = null;
  let allEqual = false;

  if (comps.length > 0) {
    if (comps[0].score === comps[comps.length - 1].score) {
      allEqual = true;
    } else {
      strongest = comps[0];
      weakest = comps[comps.length - 1];
    }
  }

  const showRank = isReady && !isPartial && team.rank != null;

  return (
    <Card className="border-primary/30 bg-primary/[0.03] shadow-sm">
      <CardHeader className="pb-4">
        <div className="flex items-start justify-between">
          <div>
            <CardDescription className="font-bold text-primary tracking-widest text-xs uppercase mb-1">Your Team</CardDescription>
            <CardTitle className="text-2xl font-display">{team.teamName}</CardTitle>
          </div>
          {showRank && (
            <div className="text-right">
              <div className="text-4xl font-display font-black text-primary">#{team.rank}</div>
              <div className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider mt-1">{formatScore(team.powerScore)} Score</div>
            </div>
          )}
        </div>
      </CardHeader>
      {showRank && (
        <CardContent>
          <div className="text-sm space-y-3 bg-background/60 rounded-md p-4 border border-primary/10 shadow-inner">
            <h4 className="font-bold text-foreground mb-1 uppercase tracking-wider text-[11px]">Why You're Ranked Here</h4>
            <p className="text-muted-foreground leading-relaxed mb-3">You rank <strong className="text-foreground">#{team.rank}</strong> with an <strong className="text-foreground">{formatScore(team.powerScore)}</strong> Power Score.</p>
            
            {allEqual ? (
               <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                <p className="leading-snug">
                  <span className="text-muted-foreground">All of your team components are performing equally relative to the league at</span> <strong className="font-mono text-foreground">{formatScore(comps[0].score)}</strong>.
                </p>
              </div>
            ) : (
              <>
                {strongest && (
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                    <p className="leading-snug">
                      <span className="text-muted-foreground">Your strongest component relative to the league is</span> <strong className="text-foreground">{strongest.name}</strong> <span className="text-muted-foreground">with a normalized score of</span> <strong className="font-mono text-foreground">{formatScore(strongest.score)}</strong>.
                    </p>
                  </div>
                )}
                {weakest && (
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
                    <p className="leading-snug">
                      <span className="text-muted-foreground">Your lowest component relative to the league is</span> <strong className="text-foreground">{weakest.name}</strong> <span className="text-muted-foreground">with a normalized score of</span> <strong className="font-mono text-foreground">{formatScore(weakest.score)}</strong>.
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </CardContent>
      )}
    </Card>
  );
}