import React, { useState } from "react";
import { LeagueOverview } from "@workspace/api-client-react";
import { Users } from "lucide-react";
import { TeamRoster } from "./TeamRoster";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface LeagueRostersTabProps {
  overview: LeagueOverview;
}

export function LeagueRostersTab({ overview }: LeagueRostersTabProps) {
  const { rosters, teams, league } = overview;

  const defaultTeamId = league.access?.selectedTeamId || league.access?.selectedTeam?.id || teams[0]?.id || "";
  const selectionContext = `${league.id}:${defaultTeamId}`;
  const [browsedTeam, setBrowsedTeam] = useState<{ context: string; teamId: string } | null>(null);
  const selectedTeamId = browsedTeam?.context === selectionContext && teams.some(t => t.id === browsedTeam.teamId) ? browsedTeam.teamId : defaultTeamId;
  
  if (!rosters || rosters.length === 0) {
    return (
      <div className="bg-muted/30 border border-dashed rounded-xl p-12 text-center">
        <Users className="h-10 w-10 text-muted-foreground mx-auto mb-4 opacity-50" />
        <h3 className="text-lg font-medium mb-1">No rosters yet</h3>
        <p className="text-muted-foreground text-sm">Sync the league and they'll show up here.</p>
      </div>
    );
  }

  const selectedRoster = rosters.find(r => r.teamId === selectedTeamId);
  const selectedTeam = teams.find(t => t.id === selectedRoster?.teamId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-foreground">Rosters</h2>
          <p className="mt-1 text-sm text-muted-foreground">Lineups, player values and this week's points.</p>
        </div>
        <div className="w-full sm:w-64">
          <Select value={selectedTeamId} onValueChange={teamId => setBrowsedTeam({ context: selectionContext, teamId })}>
            <SelectTrigger aria-label="Browse team roster" data-testid="select-roster-team" className="rounded-full">
              <SelectValue placeholder="Select team" />
            </SelectTrigger>
            <SelectContent>
              {teams.map(t => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}{t.id === league.access?.selectedTeamId ? " (You)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {selectedRoster ? (
        <TeamRoster roster={selectedRoster} team={selectedTeam} />
      ) : (
        <div className="rounded-2xl border border-dashed border-border/70 p-8 text-center text-muted-foreground">No roster for this team yet.</div>
      )}
    </div>
  );
}
