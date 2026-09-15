import React, { useState } from "react";
import { PowerRankingTeam, LeagueOverview, PowerRankingConfiguration } from "@workspace/api-client-react";
import { ChevronDown, ChevronUp } from "lucide-react";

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
  const formatMarketValue = (val: number | null | undefined) => val == null ? "—" : val.toLocaleString();
  const formatRecord = (rec: any) => {
    if (rec.wins == null) return "—";
    return `${rec.wins}-${rec.losses ?? 0}${rec.ties ? `-${rec.ties}` : ""}`;
  };

  return (
    <div className="rounded-lg border shadow-sm overflow-hidden bg-card">
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-muted/50 border-b text-muted-foreground uppercase text-[11px] font-bold tracking-wider">
            <tr>
              <th className="px-3 py-3.5 w-10"></th>
              <th className="px-5 py-3.5 text-center w-16">Rank</th>
              <th className="px-5 py-3.5">Team</th>
              <th className="px-5 py-3.5 text-right">Score</th>
              <th className="px-5 py-3.5 text-right hidden sm:table-cell">Record</th>
              <th className="px-5 py-3.5 text-right hidden md:table-cell">Starters</th>
               <th className="px-5 py-3.5 text-right hidden lg:table-cell">PF</th>
               <th className="px-5 py-3.5 text-right hidden lg:table-cell">PA</th>
               <th className="px-5 py-3.5 text-right hidden lg:table-cell">SOS</th>
               <th className="px-5 py-3.5 text-right hidden lg:table-cell">Bench</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {displayRankings.map((team) => {
              const isSelected = team.teamId === selectedTeamId;
              const managerName = overview.teams.find(t => t.id === team.teamId)?.managerName || "Unknown";
              const showRankAndScore = isReady && !isPartial;
              
              return (
                <React.Fragment key={team.teamId}>
                  <tr className={`hover:bg-accent/50 transition-colors ${expandedId === team.teamId ? 'bg-accent/30' : ''} ${isSelected ? 'bg-primary/[0.02]' : ''}`}>
                    <td className={`px-3 py-4 text-center ${isSelected ? 'border-l-4 border-l-primary' : 'border-l-4 border-l-transparent'}`}>
                      <button
                        onClick={() => setExpandedId(expandedId === team.teamId ? null : team.teamId)}
                        aria-expanded={expandedId === team.teamId}
                        aria-controls={`team-details-${team.teamId}`}
                        className="p-1 rounded-md hover:bg-accent focus:outline-none focus:ring-2 focus:ring-primary text-muted-foreground hover:text-foreground"
                        aria-label="Toggle details"
                      >
                        {expandedId === team.teamId ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                    </td>
                    <td className="px-5 py-4 text-center font-display font-black text-xl text-primary">
                      {showRankAndScore && team.rank != null ? `#${team.rank}` : "—"}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex flex-col">
                        <div className="font-semibold text-foreground truncate max-w-[150px] sm:max-w-[200px] flex items-center gap-2">
                          {team.teamName}
                          {isSelected && <span className="text-[9px] uppercase tracking-wider font-bold bg-primary/10 text-primary px-1.5 py-0.5 rounded">Your Team</span>}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">{managerName}</div>
                      </div>
                    </td>
                    <td className="px-5 py-4 text-right font-mono font-bold text-base">
                      {showRankAndScore ? formatScore(team.powerScore) : "—"}
                    </td>
                    <td className="px-5 py-4 text-right hidden sm:table-cell text-muted-foreground font-mono font-medium">
                      {formatRecord(team.record)}
                    </td>
                    <td className="px-5 py-4 text-right hidden md:table-cell text-muted-foreground font-mono font-medium">
                      {formatMarketValue(team.startingRosterValue)}
                    </td>
                    <td className="px-5 py-4 text-right hidden lg:table-cell text-muted-foreground font-mono font-medium">
                      {formatScore(team.pointsFor)}
                    </td>
                    <td className="px-5 py-4 text-right hidden lg:table-cell text-muted-foreground font-mono font-medium">
                      {formatScore(team.pointsAgainst)}
                    </td>
                     <td className="px-5 py-4 text-right hidden lg:table-cell text-muted-foreground font-mono font-medium">
                      {formatScore(team.strengthOfSchedule)}
                    </td>
                     <td className="px-5 py-4 text-right hidden lg:table-cell text-muted-foreground font-mono font-medium">
                      {formatMarketValue(team.benchValue)}
                    </td>
                  </tr>
                  {expandedId === team.teamId && (
                    <tr>
                      <td colSpan={10} className="p-0 border-b-2 border-primary" id={`team-details-${team.teamId}`}>
                        <div className="bg-muted/20 p-5 sm:p-7 shadow-inner">
                          <TeamComponentDetails team={team} configuration={configuration} />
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

function TeamComponentDetails({ team, configuration }: { team: PowerRankingTeam, configuration: PowerRankingConfiguration }) {
  const c = team.components;
  const w = configuration.weights;
  
  const formatScore = (val: number | null | undefined) => val == null ? "—" : val.toFixed(1);
  const formatMarketValue = (val: number | null | undefined) => val == null ? "—" : val.toLocaleString();
  const formatRecord = (rec: any) => {
    if (rec.wins == null) return "—";
    return `${rec.wins}-${rec.losses ?? 0}${rec.ties ? `-${rec.ties}` : ""}`;
  };
  
  const formatWeight = (val: number) => {
    if (val <= 1) return (val * 100).toFixed(0);
    return val.toFixed(0);
  };

  const items = [
    { label: "Starting Roster Market Value", weight: formatWeight(w.startingRosterValue), raw: formatMarketValue(team.startingRosterValue), norm: c.startingRosterValue.normalized },
    { label: "Record", weight: formatWeight(w.record), raw: formatRecord(team.record), norm: c.record.normalized },
    { label: "Points For", weight: formatWeight(w.pointsFor), raw: formatScore(team.pointsFor), norm: c.pointsFor.normalized },
    { label: "Strength of Schedule", weight: formatWeight(w.strengthOfSchedule), raw: formatScore(team.strengthOfSchedule), norm: c.strengthOfSchedule.normalized },
    { label: "Points Against", weight: formatWeight(w.pointsAgainst), raw: formatScore(team.pointsAgainst), norm: c.pointsAgainst.normalized },
    { label: "Bench Market Value", weight: formatWeight(w.benchValue), raw: formatMarketValue(team.benchValue), norm: c.benchValue.normalized },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-16 gap-y-8">
      <div className="space-y-5">
        <h4 className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground border-b pb-2">Power Score Factors</h4>
        {items.slice(0, 3).map(item => (
          <ComponentBar key={item.label} {...item} />
        ))}
      </div>
      <div className="space-y-5">
        <h4 className="text-[11px] font-bold uppercase tracking-widest text-transparent border-b pb-2 hidden md:block select-none">More</h4>
        {items.slice(3).map(item => (
          <ComponentBar key={item.label} {...item} />
        ))}
      </div>
    </div>
  );
}

function ComponentBar({ label, weight, raw, norm }: { label: string, weight: string, raw: string | number, norm: number | null }) {
  const isMissing = norm == null;
  const formatScore = (val: number | null | undefined) => val == null ? "—" : val.toFixed(1);
  return (
    <div className="text-sm">
      <div className="flex justify-between items-baseline mb-2">
        <span className="font-semibold text-foreground text-xs">{label} <span className="text-muted-foreground font-medium text-[10px] ml-1.5 uppercase tracking-wider">({weight}%)</span></span>
        <span className="font-mono font-bold text-foreground/80 text-xs">{raw}</span>
      </div>
      <div className="flex items-center gap-4">
        <div className="flex-1 h-2.5 bg-muted rounded-full overflow-hidden shadow-inner border border-border/50">
          {!isMissing && (
            <div 
              className="h-full bg-primary transition-all duration-500 ease-out" 
              style={{ width: `${Math.max(0, Math.min(100, norm))}%` }}
            />
          )}
        </div>
        <div className="w-10 text-right font-mono text-sm font-bold text-muted-foreground">
          {isMissing ? "—" : formatScore(norm)}
        </div>
      </div>
    </div>
  );
}