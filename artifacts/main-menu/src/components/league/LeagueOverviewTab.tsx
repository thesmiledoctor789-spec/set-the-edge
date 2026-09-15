import React from "react";
import { Badge } from "@/components/ui/badge";
import { Trophy, Settings, AlertCircle, Calendar, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LeagueOverview, LeagueOverviewMatchup } from "@workspace/api-client-react";
import { formatRecord, formatPoints, getMatchupOutcome } from "./LeagueHelpers";
import { TeamRoster } from "./TeamRoster";
import { LeagueSettingsDetails } from "./LeagueSettingsDetails";

interface LeagueOverviewTabProps {
  overview: LeagueOverview;
  onChangeTeam: (teamId: string) => void;
  onViewRoster?: () => void;
}

function MiniMatchupCard({ matchup, teamId, label }: { matchup: LeagueOverviewMatchup, teamId: string, label: string }) {
  const p1 = matchup.participants.find(p => p.teamId === teamId);
  const opponents = matchup.participants.filter(p => p.teamId !== teamId);
  
  return (
    <div className="rounded-lg border bg-card overflow-hidden flex flex-col text-sm h-full">
      <div className="bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground border-b flex justify-between">
        <span className="font-semibold">{label}</span>
        <span>Week {matchup.week} • {matchup.completionState}</span>
      </div>
      <div className="flex flex-col divide-y flex-1">
        {[p1, ...(opponents.length ? opponents : [undefined])].map((p, i) => {
           if (!p) {
             if (i === 1) {
               return (
                 <div key="unavailable" className="p-2 flex justify-between items-center text-muted-foreground italic text-xs h-full min-h-[36px]">
                   <span>Opponent unavailable</span>
                   <span>-</span>
                 </div>
               );
             }
             return null;
           }
           
           const isMe = p.teamId === teamId;
           const outcome = p.teamId ? getMatchupOutcome(matchup, p.teamId) : null;
           const rowWinner = outcome === "W";
           const rowLoser = outcome === "L";
           const rowTie = outcome === "T";
           
           return (
             <div key={i} className={`p-2 flex justify-between items-center h-full min-h-[36px] ${rowWinner ? 'bg-primary/5' : ''}`}>
               <div className="font-medium truncate pr-2 flex items-center gap-2">
                 <span className={isMe ? 'font-bold' : ''}>{p.teamName || "Unknown Team"}</span>
               </div>
               <div className="flex items-center gap-1 shrink-0">
                  {rowWinner && <Badge variant="default" className="text-[10px] px-1 h-4">W</Badge>}
                  {rowLoser && <Badge variant="outline" className="text-[10px] px-1 h-4 opacity-50">L</Badge>}
                  {rowTie && <Badge variant="secondary" className="text-[10px] px-1 h-4 opacity-75">T</Badge>}
                  <span className="font-mono tabular-nums text-xs font-semibold">
                    {formatPoints(p.score)}
                  </span>
               </div>
             </div>
           );
        })}
      </div>
    </div>
  );
}

export function LeagueOverviewTab({ overview, onChangeTeam, onViewRoster }: LeagueOverviewTabProps) {
  const { league, standings, teams, matchups, rosters, observedWeek } = overview;
  
  const selectedTeamId = league.access?.selectedTeamId || league.access?.selectedTeam?.id;
  const selectedTeam = (selectedTeamId ? teams.find(t => t.id === selectedTeamId) : null) || league.access?.selectedTeam;
  const selectedTeamStanding = selectedTeamId ? standings.rows.find(r => r.teamId === selectedTeamId) : null;
  const selectedRoster = selectedTeamId ? rosters.find(r => r.teamId === selectedTeamId) : null;

  const myMatchups = selectedTeamId 
    ? matchups.filter(m => m.participants.some(p => p.teamId === selectedTeamId)).sort((a, b) => a.week - b.week)
    : [];

  const currentMatchup = observedWeek !== null
    ? myMatchups.find(m => m.week === observedWeek) : undefined;
  const nextMatchup = observedWeek !== null
    ? myMatchups.find(m => m.week > observedWeek) : undefined;
  const recentMatchups = myMatchups
    .filter(m => observedWeek === null || m.week < observedWeek).reverse().slice(0, 3);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      
      {/* 1. Summary */}
      <div className="order-1 lg:col-span-2 lg:col-start-1 lg:row-start-1 flex flex-col gap-6">
        <div className="rounded-xl border border-border bg-card p-6">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Trophy className="h-5 w-5 text-primary" />
            Your Team
          </h3>
          {selectedTeam ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-16 h-16 rounded-full bg-accent flex items-center justify-center text-xl font-bold text-accent-foreground border-2 border-primary/20 shrink-0">
                  {selectedTeam.name.substring(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 flex flex-col gap-1">
                  <h4 className="text-xl font-bold truncate pr-2">{selectedTeam.name}</h4>
                  {selectedTeam.managerName && <div className="text-sm text-muted-foreground truncate">Managed by {selectedTeam.managerName}</div>}
                  <div className="flex items-center gap-2 flex-wrap mt-1">
                    <Badge variant="outline" className="text-xs">Unverified Preferences</Badge>
                    {selectedTeamStanding?.rank && (
                      <Badge variant="secondary" className="text-xs">Rank #{selectedTeamStanding.rank}</Badge>
                    )}
                    {selectedTeamStanding && (
                      <>
                        <span className="text-xs text-muted-foreground font-medium bg-muted/30 px-2 py-0.5 rounded border border-muted" title="Record (W-L-T)">
                          {formatRecord(selectedTeamStanding)}
                        </span>
                        <span className="text-xs text-muted-foreground font-medium bg-muted/30 px-2 py-0.5 rounded border border-muted" title="Points For">
                          PF: {formatPoints(selectedTeamStanding.pointsFor)}
                        </span>
                        <span className="text-xs text-muted-foreground font-medium bg-muted/30 px-2 py-0.5 rounded border border-muted" title="Points Against">
                          PA: {formatPoints(selectedTeamStanding.pointsAgainst)}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={() => onChangeTeam(selectedTeam.id)} className="shrink-0 self-start sm:self-center">
                Change Team
              </Button>
            </div>
          ) : (
            <div className="bg-muted/50 border border-dashed rounded-lg p-6 text-center">
              <p className="text-muted-foreground mb-4">No team has been linked to your account yet.</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onChangeTeam("__none__")}
              >
                Select Your Team
              </Button>
            </div>
          )}
        </div>

        {league.status === "IMPORTED" && (
          <div className="rounded-xl border border-warning/50 bg-warning/10 p-6 flex items-start gap-4">
            <AlertCircle className="h-6 w-6 text-warning shrink-0" />
            <div>
              <h3 className="font-semibold text-warning-foreground">League Imported (Not Synchronized)</h3>
              <p className="text-sm text-warning-foreground/80 mt-1">
                {league.provider === "sleeper"
                  ? "Showing the imported snapshot. Use Sync Now above to refresh available season data."
                  : "Showing your saved import. Automatic season synchronization is not available for this league."}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* 2. Matchups */}
      <div className="order-2 lg:col-span-2 lg:col-start-1 lg:row-start-2 flex flex-col gap-4">
        <h3 className="text-lg font-semibold flex items-center gap-2">
          <Calendar className="h-5 w-5 text-primary" />
          Matchups
        </h3>
        {selectedTeamId ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {currentMatchup ? (
              <MiniMatchupCard 
                matchup={currentMatchup} 
                teamId={selectedTeamId} 
                label={currentMatchup.week === observedWeek ? `Week ${currentMatchup.week} (Latest available)` : `Week ${currentMatchup.week}`} 
              />
            ) : (
              <div className="bg-muted/30 border border-dashed rounded-lg p-6 text-center text-sm text-muted-foreground flex items-center justify-center">
                {observedWeek === null
                  ? "No observed matchup week is available yet."
                  : `No persisted matchup available for Week ${observedWeek}.`}
              </div>
            )}
            {nextMatchup && <MiniMatchupCard matchup={nextMatchup} teamId={selectedTeamId} label={`Week ${nextMatchup.week} (Next)`} />}
          </div>
        ) : (
          <div className="bg-muted/30 border border-dashed rounded-lg p-6 text-center text-sm text-muted-foreground">
            Select a team to view matchups.
          </div>
        )}
      </div>

      {/* 3. Standings */}
      <div className="order-3 min-w-0 lg:col-span-1 lg:col-start-3 lg:row-start-1 lg:row-span-3 flex flex-col h-full">
        <div className="rounded-xl border border-border bg-card overflow-hidden flex flex-col h-full">
          <div className="p-4 border-b bg-muted/20 flex justify-between items-center">
            <h3 className="font-semibold">Standings Overview</h3>
            {standings.rankSource && standings.rankSource !== "UNAVAILABLE" && <Badge variant="outline" className="text-xs">{standings.rankSource} Ranks</Badge>}
          </div>
          {standings.rows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/10 text-muted-foreground text-xs">
                    <th className="px-3 py-2 text-left font-medium">Rank</th>
                    <th className="px-3 py-2 text-left font-medium">Team</th>
                    <th className="px-3 py-2 text-right font-medium">W-L-T</th>
                    <th className="px-3 py-2 text-right font-medium" title="Points For">PF</th>
                    <th className="px-3 py-2 text-right font-medium" title="Points Against">PA</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {standings.rows.map((row) => {
                    const isSelected = row.teamId === selectedTeamId;
                    return (
                      <tr 
                        key={row.id} 
                        className={`transition-colors hover:bg-muted/30 ${isSelected ? 'bg-primary/5' : ''}`}
                      >
                        <td className="px-3 py-2 font-medium">
                          {row.rank ? `#${row.rank}` : "-"}
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-medium truncate max-w-[120px] sm:max-w-[160px] lg:max-w-[120px]">{row.teamName}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tracking-tighter text-xs">
                          {formatRecord(row)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-xs">{formatPoints(row.pointsFor)}</td>
                        <td className="px-3 py-2 text-right font-mono text-xs">{formatPoints(row.pointsAgainst)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-6 text-center text-sm text-muted-foreground border-t border-dashed">
              No standings available.
            </div>
          )}
        </div>
      </div>

      {/* 4. Roster Preview */}
      <div className="order-4 lg:col-span-2 lg:col-start-1 lg:row-start-3 flex flex-col gap-4">
        <h3 className="text-lg font-semibold flex items-center gap-2">
          <Users className="h-5 w-5 text-primary" />
          Roster Preview
        </h3>
        {selectedRoster ? (
          <TeamRoster roster={selectedRoster} team={selectedTeam} compact onViewFull={onViewRoster} />
        ) : (
          <div className="bg-muted/30 border border-dashed rounded-lg p-6 text-center text-sm text-muted-foreground">
            {selectedTeamId ? "No roster snapshot available." : "Select a team to view roster."}
          </div>
        )}
      </div>

      {/* 5. Settings */}
      <div className="order-5 lg:col-span-1 lg:col-start-3 lg:row-start-4">
        <div className="rounded-xl border border-border bg-card p-6">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Settings className="h-5 w-5 text-muted-foreground" />
            League Settings
          </h3>
          <LeagueSettingsDetails league={league} />
        </div>
      </div>

      {/* 6. Recent Results */}
      {selectedTeamId && recentMatchups.length > 0 && (
        <div className="order-6 lg:col-span-2 lg:col-start-1 lg:row-start-4 flex flex-col gap-4">
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <Calendar className="h-5 w-5 text-primary" />
            Recent Matches
          </h3>
          <p className="text-sm text-muted-foreground">Persisted scores; results are shown only when completion is known.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            {recentMatchups.map(m => (
              <MiniMatchupCard key={m.id} matchup={m} teamId={selectedTeamId} label={`Week ${m.week}`} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
