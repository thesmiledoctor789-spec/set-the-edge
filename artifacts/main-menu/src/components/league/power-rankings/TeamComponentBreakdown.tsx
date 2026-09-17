import React from "react";
import type { PowerRankingTeam, PowerRankingConfiguration, PowerRankingComponent } from "@workspace/api-client-react";

export function TeamComponentBreakdown({ 
  team, 
  configuration,
  isPartial = false
}: { 
  team: PowerRankingTeam;
  configuration: PowerRankingConfiguration;
  isPartial?: boolean;
}) {
  const c = team.components;
  const w = configuration.weights;
  
  const formatScore = (val: number | null | undefined) => val == null ? "—" : val.toFixed(1);
  const formatRawPoints = (val: number | null | undefined) => val == null ? "—" : val.toFixed(2);
  const formatMarketValue = (val: number | null | undefined) => val == null ? "—" : `$${val.toLocaleString()}`;
  const formatRecord = (rec: PowerRankingTeam["record"]) => {
    if (rec?.wins == null || rec?.losses == null || rec?.ties == null) return "—";
    return `${rec.wins}-${rec.losses}${rec.ties > 0 ? `-${rec.ties}` : ""}`;
  };
  const formatWeight = (val: number) => {
    return (val * 100).toFixed(0);
  };

  const items = [
    { label: "Starting Roster MV", weight: w.startingRosterValue, raw: formatMarketValue(team.startingRosterValue), component: c.startingRosterValue },
    { label: "Record", weight: w.record, raw: formatRecord(team.record), component: c.record,
      extra: <p className="text-xs text-muted-foreground mt-2">Win percentage: {team.record.winPercentage == null ? "Unavailable" : `${(team.record.winPercentage * 100).toFixed(1)}%`}</p> },
    { label: "Points For", weight: w.pointsFor, raw: formatRawPoints(team.pointsFor), component: c.pointsFor },
    { label: "Strength of Schedule", weight: w.strengthOfSchedule, raw: formatRawPoints(team.strengthOfSchedule), component: c.strengthOfSchedule,
      extra: (
        <ul className="text-muted-foreground/70 italic leading-tight text-[11px] pt-2 space-y-1">
          <li>Uses opponents' season Points For, not individual matchup scores.</li>
          <li data-testid="sos-observations-unavailable">Games used: Unavailable in this summary response</li>
          <li>Opponents: Unavailable in this summary response</li>
        </ul>
      )
    },
    { label: "Points Against", weight: w.pointsAgainst, raw: formatRawPoints(team.pointsAgainst), component: c.pointsAgainst },
    { label: "Bench Market Value", weight: w.benchValue, raw: formatMarketValue(team.benchValue), component: c.benchValue },
  ];

  return (
    <div className="space-y-5 w-full whitespace-normal">
      <div className="flex flex-col sm:flex-row sm:items-baseline justify-between border-b border-border/50 pb-3 gap-2">
        <h4 className="text-[12px] font-bold uppercase tracking-widest text-foreground">
          {!isPartial && team.powerScore != null ? (
            <>Power Score: <span className="text-primary font-mono text-base ml-1">{team.powerScore.toFixed(1)}</span></>
          ) : (
            <span className="text-muted-foreground">Power Score Unavailable</span>
          )}
        </h4>
        <span className="text-[10px] text-muted-foreground uppercase tracking-widest">Weighted Contributions (Out of 100)</span>
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed">
        Each normalized component score is multiplied by its fixed weight to show
        its contribution in Power Score points. The six contributions form the
        final score only when all required data is ready; no weights are redistributed.
      </p>
      
      {isPartial && (
        <div className="text-xs text-warning bg-warning/10 px-3 py-2 rounded border border-warning/20">
          Some calculation components are incomplete or unavailable.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-8">
        {items.map(item => (
          <ComponentBar key={item.label} {...item} formatWeight={formatWeight} formatScore={formatScore} />
        ))}
      </div>
    </div>
  );
}

function ComponentBar({ label, weight, raw, component, formatWeight, formatScore, extra }: {
  label: string;
  weight: number;
  raw: string;
  component: PowerRankingComponent;
  formatWeight: (value: number) => string;
  formatScore: (value: number | null | undefined) => string;
  extra?: React.ReactNode;
}) {
  const { normalized: norm, status } = component;
  const isMissing = component.raw == null || !Number.isFinite(component.raw) ||
    norm == null || !Number.isFinite(norm) || !Number.isFinite(weight) ||
    status === "UNAVAILABLE" || status === "INCOMPLETE";
  const weightPct = formatWeight(weight);
  const weightedPoints = !isMissing ? (norm * weight) : null;

  return (
    <div className="text-sm flex flex-col min-w-0 whitespace-normal">
      <div className="flex justify-between items-baseline mb-1.5 gap-2">
        <span className="font-semibold text-foreground text-xs">{label}</span>
        <span className="font-mono font-bold text-foreground/80 text-xs truncate">{raw}</span>
      </div>
      
      <div className="flex items-center gap-3 mb-1.5">
        <div className="flex-1 h-2 bg-background rounded-full overflow-hidden border border-border/50 relative">
          {!isMissing && (
            <div 
              className="absolute top-0 left-0 h-full bg-primary transition-all duration-500 ease-out" 
               style={{ width: `${Math.max(0, Math.min(100, weightedPoints!))}%` }}
            />
          )}
          {isMissing && (
             <div className="absolute inset-0 bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(0,0,0,0.05)_4px,rgba(0,0,0,0.05)_8px)] dark:bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(255,255,255,0.05)_4px,rgba(255,255,255,0.05)_8px)]" />
          )}
        </div>
         <div className="w-16 shrink-0 whitespace-nowrap text-right font-mono text-sm font-bold text-foreground">
          {isMissing ? "—" : `${formatScore(weightedPoints)} pts`}
        </div>
      </div>
      
      <div className="flex justify-between items-center text-[10px] text-muted-foreground uppercase tracking-wider">
        <span>Normalized: {isMissing ? "—" : formatScore(norm)}</span>
        <span>× {weightPct}% weight</span>
      </div>

      {isMissing && (
        <div className="mt-2 text-[10px] text-warning/80 font-medium uppercase tracking-wider">
          Data unavailable{component.reasons.length > 0 ? `: ${component.reasons.join("; ")}` : ""}
        </div>
      )}
      
      {extra}
    </div>
  );
}
