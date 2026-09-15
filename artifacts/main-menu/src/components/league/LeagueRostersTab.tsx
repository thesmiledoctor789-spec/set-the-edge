import React from "react";
import { LeagueOverview } from "@workspace/api-client-react";
import { Users } from "lucide-react";
import { TeamRoster } from "./TeamRoster";

interface LeagueRostersTabProps {
  overview: LeagueOverview;
}

export function LeagueRostersTab({ overview }: LeagueRostersTabProps) {
  const { rosters, teams } = overview;
  
  if (!rosters || rosters.length === 0) {
    return (
      <div className="bg-muted/30 border border-dashed rounded-xl p-12 text-center">
        <Users className="h-10 w-10 text-muted-foreground mx-auto mb-4 opacity-50" />
        <h3 className="text-lg font-medium mb-1">No Rosters Available</h3>
        <p className="text-muted-foreground text-sm">
          Roster data has not been synchronized or isn't available for this league yet.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {rosters.map(roster => {
        const team = teams.find(t => t.id === roster.teamId);
        return <TeamRoster key={roster.teamId} roster={roster} team={team} />;
      })}
    </div>
  );
}
