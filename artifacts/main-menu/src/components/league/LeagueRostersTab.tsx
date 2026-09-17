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
        <h3 className="text-lg font-medium mb-1">No Rosters Available</h3>
        <p className="text-muted-foreground text-sm">
          Roster data has not been synchronized or isn't available for this league yet.
        </p>
      </div>
    );
  }

  const selectedRoster = rosters.find(r => r.teamId === selectedTeamId);
  const selectedTeam = teams.find(t => t.id === selectedRoster?.teamId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
        <div>
          <h2 className="text-xl font-bold">League Rosters</h2>
          <p className="text-sm text-muted-foreground">
            Current lineups and market values
          </p>
        </div>
        <div className="w-full sm:w-64">
          <Select
            value={selectedTeamId}
            onValueChange={teamId => setBrowsedTeam({ context: selectionContext, teamId })}
          >
            <SelectTrigger aria-label="Browse team roster" data-testid="select-roster-team">
              <SelectValue placeholder="Select Team" />
            </SelectTrigger>
            <SelectContent>
              {teams.map(t => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name} {t.id === league.access.selectedTeamId ? "(Your Team)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="text-xs text-muted-foreground space-y-1">
        <p>League last synced: {league.sync?.lastSuccessfulSyncAt ? new Date(league.sync.lastSuccessfulSyncAt).toLocaleString() : "Never"}. Browsing does not change your saved team.</p>
        {league.sync?.isStale && <p role="status" className="text-warning">Stale league data — showing the latest retained roster.</p>}
        {league.sync?.lastAttempt?.status === "FAILED" && <p role="alert" className="text-destructive">Latest sync failed: {league.sync.lastAttempt.error || "No newer roster was accepted."}</p>}
      </div>
      {selectedRoster ? (
        <TeamRoster roster={selectedRoster} team={selectedTeam} />
      ) : (
        <div className="p-8 text-center text-muted-foreground">No roster data for the selected team.</div>
      )}
    </div>
  );
}
