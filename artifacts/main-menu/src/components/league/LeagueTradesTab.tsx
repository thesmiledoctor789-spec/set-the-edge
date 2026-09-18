import React, { useState, useEffect } from "react";
import { ChevronDown, ArrowRightLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { LeaguePlayerValue, StatsGuyCredit } from "./LeaguePlayerValue";
import { UpgradePrompt, useEntitlements } from "@workspace/access";
import type { 
  LeagueOverview, 
  LeagueTradeHistory, 
  LeagueTrade, 
  LeagueTradeAsset,
  LeagueOverviewRosterPlayer
} from "@workspace/api-client-react";

function PremiumAside() {
  const { isPremium, isFounder, isLoading, isSignedIn, entitlements } = useEntitlements();
  if (isLoading || (isSignedIn && !entitlements) || isPremium || isFounder) return null;
  return (
    <div className="mt-12" data-testid="trades-premium-entry">
      <UpgradePrompt
        variant="card"
        title="Explore Premium for deeper trade insights"
        description="Advanced trade analytics are a future direction, not an available feature. Explore Premium while continuing to use your free trade history."
        href="/premium"
        ctaLabel="Explore Premium"
      />
    </div>
  );
}

export function LeagueTradesTab({ overview }: { overview: LeagueOverview }) {
  const tradeHistory: LeagueTradeHistory = overview.tradeHistory;
  
  const [selectedTeam, setSelectedTeam] = useState<string>("ALL");
  const [selectedWeek, setSelectedWeek] = useState<string>("ALL");

  useEffect(() => {
    setSelectedTeam("ALL");
    setSelectedWeek("ALL");
  }, [overview.league.id]);

  const syncInfo = (
    <>
      {tradeHistory?.capturedAt && (
        <p>Trades snapshot captured: {new Date(tradeHistory.capturedAt).toLocaleString()}</p>
      )}
      <p>League last synced: {overview.league.sync?.lastSuccessfulSyncAt ? new Date(overview.league.sync.lastSuccessfulSyncAt).toLocaleString() : "Never"}.</p>
      {overview.league.sync?.isStale && <p role="status" className="text-warning">Stale league data.</p>}
      {overview.league.sync?.lastAttempt?.status === "FAILED" && <p role="alert" className="text-destructive">Latest sync failed. Showing the last accepted trade snapshot, if available.</p>}
    </>
  );

  if (!tradeHistory || tradeHistory.availability === 'UNAVAILABLE') {
    return (
      <div className="bg-muted/20 border border-dashed rounded-xl p-10 text-center">
        <ArrowRightLeft className="h-9 w-9 mx-auto mb-3 text-muted-foreground" />
        <h3 className="font-semibold text-lg">No Trade History Available</h3>
        <p className="text-sm text-muted-foreground mt-2">
          Trade data is unavailable or has not been synchronized for this league.
        </p>
        <div className="mt-4 text-xs text-muted-foreground space-y-1">
          {syncInfo}
        </div>
      </div>
    );
  }

  const trades = [...(tradeHistory.trades || [])].sort((a, b) => {
    const timeA = a.occurredAt ? new Date(a.occurredAt).getTime() : 0;
    const timeB = b.occurredAt ? new Date(b.occurredAt).getTime() : 0;
    return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
  });
  
  const weeks = [...new Set(trades.map(t => t.week).filter(w => w !== null))].sort((a, b) => b! - a!);

  const filteredTrades = trades.filter(t => {
    if (selectedWeek !== "ALL" && String(t.week) !== selectedWeek) return false;
    if (selectedTeam !== "ALL" && !t.teams.some(team => team.teamId === selectedTeam || team.providerTeamId === selectedTeam)) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-border/50 pb-4">
        <div>
          <h2 className="text-xl font-bold">Trade History</h2>
          <p className="text-sm text-muted-foreground mt-1">
            {trades.length} trades recorded
          </p>
        </div>
        <div className="flex items-center gap-2">
           <select 
             value={selectedTeam} 
             onChange={e => setSelectedTeam(e.target.value)} 
             className="h-9 max-w-[140px] sm:max-w-xs bg-card border border-border rounded-md px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary truncate"
             data-testid="filter-team"
             aria-label="Filter by team"
           >
             <option value="ALL">All Teams</option>
             {overview.teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
           </select>
           <select
             value={selectedWeek}
             onChange={e => setSelectedWeek(e.target.value)}
             className="h-9 max-w-[140px] sm:max-w-[140px] bg-card border border-border rounded-md px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary truncate"
             data-testid="filter-week"
             aria-label="Filter by week"
           >
             <option value="ALL">All Weeks</option>
             {weeks.map(w => <option key={w} value={String(w)}>Week {w}</option>)}
           </select>
        </div>
      </header>

      <div className="text-xs text-muted-foreground space-y-1">
        <p>Current market values are shown, not historical trade-day values. Snapshot as of {tradeHistory.marketValueSnapshotFreshness?.providerValueAsOf ? new Date(tradeHistory.marketValueSnapshotFreshness.providerValueAsOf).toLocaleString() : "unknown"}.</p>
        {syncInfo}
      </div>

      {trades.length === 0 ? (
        <div className="bg-muted/10 border border-dashed rounded-xl p-8 text-center text-muted-foreground">
          No trades recorded for this league.
        </div>
      ) : filteredTrades.length === 0 ? (
        <div className="bg-muted/10 border border-dashed rounded-xl p-8 text-center text-muted-foreground">
          No trades found matching these filters.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTrades.map(trade => (
            <TradeCard key={trade.id} trade={trade} overview={overview} />
          ))}
        </div>
      )}

      <PremiumAside />
    </div>
  );
}

function TradeCard({ trade, overview }: { trade: LeagueTrade, overview: LeagueOverview }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = `trade-details-${trade.id}`;
  
  const userTeamId = overview.league.access?.selectedTeamId || overview.league.access?.selectedTeam?.id || null;
  const isOwnTrade = userTeamId && trade.teams.some(t => t.teamId === userTeamId);

  const parsedDate = trade.occurredAt ? new Date(trade.occurredAt) : null;
  const displayDate = parsedDate && Number.isFinite(parsedDate.getTime()) 
    ? parsedDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : "Unavailable";
  const displayTime = parsedDate && Number.isFinite(parsedDate.getTime())
    ? parsedDate.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })
    : "";

  const isComplete = trade.status?.toUpperCase() === "COMPLETE";

  return (
    <article data-testid={`trade-${trade.id}`} className={`min-w-0 rounded-xl border overflow-hidden bg-card ${isOwnTrade ? "border-primary/60 ring-1 ring-primary/10" : "border-border/60"}`}>
      <header className="px-4 py-2.5 bg-muted/20 border-b border-border/50 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {trade.week != null ? <span className="font-semibold text-foreground">Week {trade.week}</span> : null}
          <span>{trade.week != null ? `· ${displayDate}` : displayDate}</span>
        </div>
        <div className="flex gap-2 items-center">
          {isOwnTrade && <Badge variant="outline" className="text-primary border-primary/40 text-[10px]">Your trade</Badge>}
          <span className={`text-[10px] uppercase font-semibold ${isComplete ? "text-muted-foreground" : "text-warning"}`}>
            {trade.status || "Status unavailable"}
          </span>
        </div>
      </header>

      <div className="p-4 flex flex-col gap-3">
        {trade.teams.map((team, idx) => (
          <div key={`${team.providerTeamId}:${idx}`} className="flex flex-col sm:flex-row sm:items-start gap-2">
            <span className="text-sm font-semibold sm:w-1/3 break-words pr-2">
              {team.teamName || overview.teams.find(t => t.id === team.teamId)?.name || `Team ${team.providerTeamId}`}
            </span>
            <div className="sm:w-2/3 flex flex-wrap gap-1">
              <span className="text-xs text-muted-foreground py-1 mr-1">{isComplete ? "Received:" : "Receiving assets:"}</span>
              {team.received.length === 0 ? (
                <span className="text-xs text-muted-foreground">No received assets recorded</span>
              ) : (
                team.received.map((asset, i) => (
                  <span key={i} className="inline-flex items-center text-xs px-2 py-1 bg-muted/40 border border-border/40 rounded-md truncate max-w-full">
                    {asset.kind === "DRAFT_PICK" 
                      ? `${asset.season || "Unknown season"} Round ${asset.round || "Unknown"} Pick${asset.originalTeamName || asset.originalProviderTeamId ? ` (${asset.originalTeamName || asset.originalProviderTeamId})` : ''}`
                      : asset.displayName || `Player ${asset.providerPlayerId || "unknown"}`
                    }
                  </span>
                ))
              )}
            </div>
          </div>
        ))}
      </div>
      
      {trade.warnings && trade.warnings.length > 0 && (
         <div className="px-4 pb-3">
           {trade.warnings.map((w, i) => (
             <p key={i} className="text-xs text-warning">{w}</p>
           ))}
         </div>
      )}

      <button 
        type="button" 
        aria-expanded={expanded} 
        aria-controls={detailsId} 
        onClick={() => setExpanded(!expanded)} 
        data-testid={`expand-trade-${trade.id}`}
        className="w-full flex justify-between items-center px-4 py-3 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/30 border-t border-border/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <span>{expanded ? "Hide" : "Show"} trade details</span><ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>

      {expanded && (
        <div id={detailsId} className="p-4 border-t border-border/50 bg-muted/5 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <StatsGuyCredit />
            <div className="text-right text-xs text-muted-foreground">
              <p>Transaction ID: {trade.id}</p>
              {displayDate !== "Unavailable" && (
                <p>{displayDate} {displayTime}</p>
              )}
            </div>
          </div>
          <div className={`grid grid-cols-1 ${trade.teams.length >= 3 ? "lg:grid-cols-3" : "lg:grid-cols-2"} gap-6`}>
            {trade.teams.map((team, idx) => (
              <section key={`${team.providerTeamId}:${idx}`} className="border border-border/50 rounded-lg bg-card overflow-hidden">
                <h4 className="px-3 py-2 text-sm font-bold bg-muted/30 border-b border-border/50">
                  {team.teamName || overview.teams.find(t => t.id === team.teamId)?.name || `Team ${team.providerTeamId}`}
                </h4>
                <div className="p-0">
                  <h5 className="px-3 py-1.5 text-[10px] uppercase font-bold tracking-wider text-muted-foreground border-b border-border/30 bg-muted/10">{isComplete ? "Received" : "Reported receiving assets"}</h5>
                  <div className="divide-y divide-border/30">
                    {team.received.length === 0 ? (
                      <p className="px-3 py-3 text-xs text-muted-foreground">No received assets recorded</p>
                    ) : (
                      team.received.map((asset, i) => <AssetRow key={i} asset={asset} />)
                    )}
                  </div>
                  
                  <h5 className="px-3 py-1.5 text-[10px] uppercase font-bold tracking-wider text-muted-foreground border-y border-border/30 bg-muted/10 mt-3">{isComplete ? "Sent" : "Reported sending assets"}</h5>
                  <div className="divide-y divide-border/30">
                    {team.sent.length === 0 ? (
                      <p className="px-3 py-3 text-xs text-muted-foreground">No sent assets recorded</p>
                    ) : (
                      team.sent.map((asset, i) => <AssetRow key={i} asset={asset} />)
                    )}
                  </div>
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </article>
  );
}

function AssetRow({ asset }: { asset: LeagueTradeAsset }) {
  if (asset.kind === "DRAFT_PICK") {
    return (
      <div className="px-3 py-2 flex items-start gap-3">
        <span className="text-[10px] font-semibold text-muted-foreground w-8 shrink-0 pt-1">PICK</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium break-words">{asset.season || "Unknown season"} Round {asset.round || "Unknown"} Pick</p>
          {(asset.originalTeamName || asset.originalProviderTeamId) && <p className="text-xs text-muted-foreground mt-0.5">Origin: {asset.originalTeamName || asset.originalProviderTeamId}</p>}
        </div>
      </div>
    );
  }

  const playerForValue: Pick<LeagueOverviewRosterPlayer, "marketValueStatus" | "providerMarketValue" | "draftIquMarketValue" | "marketValue"> = {
    marketValueStatus: asset.marketValueStatus,
    providerMarketValue: asset.providerMarketValue,
    draftIquMarketValue: asset.draftIquMarketValue,
    marketValue: asset.marketValue
  };

  return (
    <div className="px-3 py-2 flex items-start gap-3">
      <span className="text-[10px] font-semibold text-muted-foreground w-8 shrink-0 pt-1">{asset.position || "—"}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium break-words">
          {asset.displayName || `Unresolved player · ${asset.providerPlayerId || "unknown"}`}
        </p>
        <div className="text-xs mt-1 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
          <span className="text-muted-foreground">Current market value:</span>
          <LeaguePlayerValue player={playerForValue} />
        </div>
        {!asset.canonicalPlayerId && <p className="text-[10px] text-warning mt-1">Player identity unresolved</p>}
      </div>
    </div>
  );
}
