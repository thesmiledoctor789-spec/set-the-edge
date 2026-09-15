import React from "react";
import { Badge } from "@/components/ui/badge";
import { LeagueOverview } from "@workspace/api-client-react";
import { Calendar } from "lucide-react";
import { getMatchupOutcome, formatPoints } from "./LeagueHelpers";

interface LeagueMatchupsTabProps {
  overview: LeagueOverview;
}

export function LeagueMatchupsTab({ overview }: LeagueMatchupsTabProps) {
  const { matchups, observedWeek } = overview;
  
  if (!matchups || matchups.length === 0) {
    return (
      <div className="bg-muted/30 border border-dashed rounded-xl p-12 text-center">
        <Calendar className="h-10 w-10 text-muted-foreground mx-auto mb-4 opacity-50" />
        <h3 className="text-lg font-medium mb-1">No Matchups Available</h3>
        <p className="text-muted-foreground text-sm">
          Matchup data has not been synchronized or isn't available for this league yet.
        </p>
      </div>
    );
  }

  // Group by week
  const matchupsByWeek = matchups.reduce((acc, matchup) => {
    if (!acc[matchup.week]) {
      acc[matchup.week] = [];
    }
    acc[matchup.week].push(matchup);
    return acc;
  }, {} as Record<number, typeof matchups>);

  const weeks = Object.keys(matchupsByWeek).map(Number).sort((a, b) => b - a); // newest first

  return (
    <div className="space-y-8">
      {weeks.map(week => (
        <div key={week} className="space-y-4">
          <div className="flex items-center gap-3 border-b pb-2">
            <h3 className="text-lg font-bold">Week {week}</h3>
            {observedWeek === week && (
              <Badge variant="secondary" className="text-[10px]">Latest Available</Badge>
            )}
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {matchupsByWeek[week].map(matchup => {
              return (
                <div key={matchup.id} className="rounded-xl border bg-card p-0 overflow-hidden flex flex-col">
                  <div className="bg-muted/30 px-3 py-2 text-xs text-muted-foreground border-b flex justify-between">
                    <span>Matchup {matchup.matchupId || "-"}</span>
                    <span className="uppercase">{matchup.completionState}</span>
                  </div>
                  <div className="flex flex-col divide-y flex-1">
                    {matchup.participants.map((p, i) => {
                      const outcome = p.teamId ? getMatchupOutcome(matchup, p.teamId) : null;
                      const isWinner = outcome === "W";
                      const isLoser = outcome === "L";
                      const isTie = outcome === "T";
                      
                      return (
                        <div key={i} className={`p-3 flex justify-between items-center ${isWinner ? 'bg-primary/5' : ''}`}>
                          <div className="font-medium truncate pr-4">
                            {p.teamName || "Unknown Team"}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {isWinner && <Badge variant="default" className="text-[10px] px-1 h-4">W</Badge>}
                            {isLoser && <Badge variant="outline" className="text-[10px] px-1 h-4 opacity-50">L</Badge>}
                            {isTie && <Badge variant="secondary" className="text-[10px] px-1 h-4 opacity-75">T</Badge>}
                            <span className="font-mono tabular-nums font-semibold">
                              {formatPoints(p.score)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                    {matchup.participants.length === 1 && (
                      <div className="p-3 flex justify-between items-center text-muted-foreground italic">
                        <span>Opponent unavailable</span>
                        <span>-</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
