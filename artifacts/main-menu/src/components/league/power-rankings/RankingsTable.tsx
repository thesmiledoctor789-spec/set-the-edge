import React, { useState } from "react";
import { PowerRankingTeam, LeagueOverview, PowerRankingConfiguration } from "@workspace/api-client-react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { TeamComponentBreakdown } from "./TeamComponentBreakdown";

export function RankingsTable({
  rankings,
  isReady,
  isPartial,
  overview,
  selectedTeamId,
  configuration
}: {
  rankings: PowerRankingTeam[];
  isReady: boolean;
  isPartial: boolean;
  overview: LeagueOverview;
  selectedTeamId: string | null;
  configuration: PowerRankingConfiguration;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Partial suppresses rank, keep payload ordering or put ranked first
  const displayRankings = [...rankings].sort((a, b) => {
    if (a.rank != null && b.rank != null) return a.rank - b.rank;
    if (a.rank != null) return -1;
    if (b.rank != null) return 1;
    return 0; // keep original diagnostic ordering
  });

  const formatScore = (val: number | null | undefined) => val == null ? "—" : val.toFixed(1);
  const formatRawPoints = (val: number | null | undefined) => val == null ? "—" : val.toFixed(2);
  const formatMarketValue = (val: number | null | undefined) => val == null ? "—" : `$${val.toLocaleString()}`;
  const formatRecord = (rec: any) => {
    if (rec?.wins == null || rec?.losses == null || rec?.ties == null) return "—";
    return `${rec.wins}-${rec.losses}${rec.ties > 0 ? `-${rec.ties}` : ""}`;
  };

  return (
    <div className="rounded-lg border shadow-sm overflow-hidden bg-card">
      <div className="overflow-x-auto">
        <table aria-label="Power Rankings" className="w-full text-sm text-left whitespace-nowrap">
          <thead className="bg-muted/40 border-b border-border/50 text-muted-foreground uppercase text-[10px] font-bold tracking-widest">
            <tr>
              <th className="px-3 py-3 w-10"></th>
              <th className="px-4 py-3 text-center w-14">Rank</th>
              <th className="px-4 py-3">Team</th>
              <th className="px-4 py-3 text-right">Record</th>
              <th className="px-4 py-3 text-right">Starters</th>
              <th className="px-4 py-3 text-right">PF</th>
              <th className="px-4 py-3 text-right">SOS</th>
              <th className="px-4 py-3 text-right">PA</th>
              <th className="px-4 py-3 text-right">Bench</th>
              <th className="px-4 py-3 text-right text-foreground">Score</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {displayRankings.map((team) => {
              const isSelected = team.teamId === selectedTeamId;
              const managerName = overview.teams.find(t => t.id === team.teamId)?.managerName || "Unknown";
              const showRankAndScore = isReady && !isPartial;
              const isNumberOne = showRankAndScore && team.rank === 1;
              
              return (
                <React.Fragment key={team.teamId}>
                  <tr
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('button') && (e.target as HTMLElement).closest('button')?.getAttribute('aria-label') === 'Toggle details') {
                        return;
                      }
                      setExpandedId(expandedId === team.teamId ? null : team.teamId);
                    }}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        setExpandedId(expandedId === team.teamId ? null : team.teamId);
                      }
                    }}
                    tabIndex={0}
                    className={`group cursor-pointer hover:bg-accent/50 transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary ${expandedId === team.teamId ? 'bg-accent/30' : ''} ${isSelected ? 'bg-primary/[0.03]' : ''}`}
                    data-testid={`row-team-${team.teamId}`}
                  >
                    <td className={`px-3 py-3 text-center ${isSelected ? 'border-l-4 border-l-primary' : 'border-l-4 border-l-transparent'}`}>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedId(expandedId === team.teamId ? null : team.teamId);
                        }}
                        aria-expanded={expandedId === team.teamId}
                        aria-controls={`team-details-${team.teamId}`}
                        className="p-1 rounded-md text-muted-foreground group-hover:text-foreground hover:bg-accent focus:outline-none focus:ring-2 focus:ring-primary transition-colors"
                        aria-label="Toggle details"
                      >
                        {expandedId === team.teamId ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <div className={`inline-flex items-center justify-center w-8 h-8 rounded-full font-display font-black text-lg ${isNumberOne ? 'bg-primary/20 text-primary ring-1 ring-primary/50' : 'text-muted-foreground'}`}>
                        {showRankAndScore && team.rank != null ? team.rank : "—"}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col">
                        <div title={team.teamName} className="font-semibold text-foreground truncate max-w-[180px] flex items-center gap-2">
                          {team.teamName}
                          {isSelected && <span className="text-[9px] uppercase tracking-wider font-bold bg-primary/10 text-primary px-1.5 py-0.5 rounded">You</span>}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">{managerName}</div>
                        <div className="lg:hidden text-xs font-mono text-primary mt-1">
                          Power Score: {showRankAndScore ? formatScore(team.powerScore) : "Unavailable"}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right text-muted-foreground font-mono font-medium">
                      {formatRecord(team.record)}
                    </td>
                    <td className="px-4 py-3 text-right text-muted-foreground font-mono font-medium">
                      {formatMarketValue(team.startingRosterValue)}
                    </td>
                    <td className="px-4 py-3 text-right text-muted-foreground font-mono font-medium">
                      {formatRawPoints(team.pointsFor)}
                    </td>
                    <td className="px-4 py-3 text-right text-muted-foreground font-mono font-medium">
                      {formatRawPoints(team.strengthOfSchedule)}
                    </td>
                    <td className="px-4 py-3 text-right text-muted-foreground font-mono font-medium">
                      {formatRawPoints(team.pointsAgainst)}
                    </td>
                    <td className="px-4 py-3 text-right text-muted-foreground font-mono font-medium">
                      {formatMarketValue(team.benchValue)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-base text-foreground">
                      {showRankAndScore ? formatScore(team.powerScore) : "—"}
                    </td>
                  </tr>
                  {expandedId === team.teamId && (
                    <tr>
                      <td colSpan={10} className="p-0 border-b border-primary/20" id={`team-details-${team.teamId}`}>
                        <div className="w-full max-w-[calc(100vw-2rem)] md:max-w-none overflow-x-auto bg-muted/10 p-5 sm:p-6 shadow-inner border-t border-border/50">
                          <div className="min-w-0">
                            <TeamComponentBreakdown team={team} configuration={configuration} isPartial={isPartial} />
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
