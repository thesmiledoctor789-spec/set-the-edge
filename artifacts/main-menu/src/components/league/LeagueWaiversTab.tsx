import React, { useState, useEffect } from "react";
import { ChevronDown, FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { LeaguePlayerValue, StatsGuyCredit } from "./LeaguePlayerValue";
import { UpgradePrompt, useEntitlements } from "@workspace/access";
import type { 
  LeagueOverview,
  LeagueTradeAsset,
  LeagueOverviewRosterPlayer,
  LeagueWaiverTransaction
} from "@workspace/api-client-react";

function PremiumAside() {
  const { isPremium, isFounder, isLoading, isSignedIn, entitlements } = useEntitlements();
  if (isLoading || (isSignedIn && !entitlements) || isPremium || isFounder) return null;
  return (
    <div className="mt-12" data-testid="waivers-premium-entry">
      <UpgradePrompt
        variant="card"
        title="Explore Premium for deeper waiver insights"
        description="Advanced waiver analytics are a future direction, not an available feature. Your current waiver and free-agent history remains free."
        href="/premium"
        ctaLabel="Explore Premium"
      />
    </div>
  );
}

export function LeagueWaiversTab({ overview }: { overview: LeagueOverview }) {
  const waiverHistory = overview.waiverHistory;
  
  const [selectedTeam, setSelectedTeam] = useState<string>("ALL");
  const [selectedWeek, setSelectedWeek] = useState<string>("ALL");

  useEffect(() => {
    setSelectedTeam("ALL");
    setSelectedWeek("ALL");
  }, [overview.league.id]);

  const syncInfo = (
    <>
      {waiverHistory?.capturedAt && (
        <p>Waivers snapshot captured: {new Date(waiverHistory.capturedAt).toLocaleString()}</p>
      )}
      <p>League last synced: {overview.league.sync?.lastSuccessfulSyncAt ? new Date(overview.league.sync.lastSuccessfulSyncAt).toLocaleString() : "Never"}.</p>
      {overview.league.sync?.isStale && <p role="status" className="text-warning">Stale league data.</p>}
      {overview.league.sync?.lastAttempt?.status === "FAILED" && <p role="alert" className="text-destructive">Latest sync failed. Showing the last accepted waiver snapshot, if available.</p>}
    </>
  );

  if (!waiverHistory || waiverHistory.availability === 'UNAVAILABLE') {
    return (
      <div className="bg-muted/20 border border-dashed rounded-xl p-10 text-center">
        <FileText className="h-9 w-9 mx-auto mb-3 text-muted-foreground" />
        <h3 className="font-semibold text-lg">Transaction History Unavailable</h3>
        <p className="text-sm text-muted-foreground mt-2">
          Waiver and free agent data is unavailable or has not been synchronized for this league.
        </p>
        <div className="mt-4 text-xs text-muted-foreground space-y-1">
          {syncInfo}
        </div>
      </div>
    );
  }

  const transactions = [...(waiverHistory.transactions || [])].sort((a, b) => {
    const timeA = a.occurredAt ? new Date(a.occurredAt).getTime() : 0;
    const timeB = b.occurredAt ? new Date(b.occurredAt).getTime() : 0;
    return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
  });
  
  const weeks = [...new Set(transactions.map(t => t.week).filter(w => w !== null))].sort((a, b) => b! - a!);

  const filteredTransactions = transactions.filter(t => {
    if (selectedWeek !== "ALL" && String(t.week) !== selectedWeek) return false;
    if (selectedTeam !== "ALL" && !t.teams.some(team => team.teamId === selectedTeam || team.providerTeamId === selectedTeam)) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-border/50 pb-4">
        <div>
          <h2 className="text-xl font-bold">Transaction History</h2>
          <p className="text-sm text-muted-foreground mt-1">
            {transactions.length} transactions recorded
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
        <p>Current market values are shown, not historical transaction-day values. Snapshot as of {waiverHistory.marketValueSnapshotFreshness?.providerValueAsOf ? new Date(waiverHistory.marketValueSnapshotFreshness.providerValueAsOf).toLocaleString() : "unknown"}.</p>
        {syncInfo}
      </div>

      {transactions.length === 0 ? (
        <div className="bg-muted/10 border border-dashed rounded-xl p-8 text-center text-muted-foreground">
          No waiver activity found.
        </div>
      ) : filteredTransactions.length === 0 ? (
        <div className="bg-muted/10 border border-dashed rounded-xl p-8 text-center text-muted-foreground">
          No transactions found matching these filters.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTransactions.map(transaction => (
            <TransactionCard key={transaction.id} transaction={transaction} overview={overview} />
          ))}
        </div>
      )}

      <PremiumAside />
    </div>
  );
}

function getTypeLabel(type: string | undefined | null) {
  if (!type) return "UNKNOWN";
  switch(type.toUpperCase()) {
    case "WAIVER": return "Waiver Claim";
    case "FREE_AGENT": return "Free Agent";
    case "ADD": return "Add";
    case "DROP": return "Drop";
    case "UNKNOWN": return "Unknown";
    default: return type.replace(/_/g, ' ');
  }
}

function TransactionCard({ transaction, overview }: { transaction: LeagueWaiverTransaction, overview: LeagueOverview }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = `transaction-details-${transaction.id}`;
  
  const userTeamId = overview.league.access?.selectedTeamId || overview.league.access?.selectedTeam?.id || null;
  const isOwnTransaction = userTeamId && transaction.teams.some(t => t.teamId === userTeamId);

  const parsedDate = transaction.occurredAt ? new Date(transaction.occurredAt) : null;
  const displayDate = parsedDate && Number.isFinite(parsedDate.getTime()) 
    ? parsedDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : "Unavailable";
  const displayTime = parsedDate && Number.isFinite(parsedDate.getTime())
    ? parsedDate.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })
    : "";

  const isComplete = transaction.status?.toUpperCase() === "COMPLETE";
  const isFailed = transaction.status?.toUpperCase() === "FAILED";

  const typeLabel = getTypeLabel(transaction.type);
  const hasBid = transaction.waiverBid !== null && transaction.waiverBid !== undefined;

  return (
    <article data-testid={`transaction-${transaction.id}`} className={`min-w-0 rounded-xl border overflow-hidden bg-card ${isOwnTransaction ? "border-primary/60 ring-1 ring-primary/10" : "border-border/60"}`}>
      <header className="px-4 py-2.5 bg-muted/20 border-b border-border/50 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {transaction.week != null ? <span className="font-semibold text-foreground">Week {transaction.week}</span> : null}
          <span>{transaction.week != null ? `· ${displayDate}` : displayDate}</span>
          <span className="px-1.5 py-0.5 rounded-sm bg-background border border-border/50 font-medium text-foreground uppercase tracking-wide text-[10px] ml-1">
            {typeLabel}
          </span>
          {hasBid && (
            <span className="px-1.5 py-0.5 rounded-sm bg-primary/10 text-primary border border-primary/20 font-mono text-[10px]">
              Waiver Bid: ${transaction.waiverBid}
            </span>
          )}
        </div>
        <div className="flex gap-2 items-center">
          {isOwnTransaction && <Badge variant="outline" className="text-primary border-primary/40 text-[10px]">Your transaction</Badge>}
          <span className={`text-[10px] uppercase font-semibold ${isComplete ? "text-muted-foreground" : "text-warning"}`}>
            {transaction.status || "Status unavailable"}
          </span>
        </div>
      </header>

      <div className="p-4 flex flex-col gap-4">
        {transaction.teams.map((team, idx) => {
          const teamName = team.teamName || overview.teams.find(t => t.id === team.teamId)?.name || `Team ${team.providerTeamId}`;
          const isUnknown = team.added.length === 0 && team.dropped.length === 0;
          
          return (
            <div key={`${team.providerTeamId}:${idx}`} className="flex flex-col sm:flex-row sm:items-start gap-4">
              <span className="text-sm font-semibold sm:w-1/4 break-words pr-2">
                {teamName}
              </span>
              
              <div className="sm:w-3/4 flex flex-col gap-2">
                {isUnknown && (
                  <span className="text-xs text-muted-foreground">No player movements recorded.</span>
                )}
                
                {team.added.length > 0 && (
                  <div className="flex flex-wrap gap-1 items-start">
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-500 py-1 mr-1 uppercase tracking-wider text-[10px] w-28 shrink-0">{isComplete ? "Added" : "Requested add"}</span>
                    <div className="flex flex-wrap gap-1 flex-1">
                      {team.added.map((asset, i) => (
                        <span key={`add-${i}`} className="inline-flex items-center text-xs px-2 py-1 bg-emerald-500/10 border border-emerald-500/20 text-foreground rounded-md whitespace-normal break-words text-left max-w-full">
                          {asset.kind === "DRAFT_PICK" 
                            ? `${asset.season || "Unknown season"} Round ${asset.round || "Unknown"} Pick${asset.originalTeamName || asset.originalProviderTeamId ? ` (${asset.originalTeamName || asset.originalProviderTeamId})` : ''}`
                            : asset.displayName || `Player ${asset.providerPlayerId || "unknown"}`
                          }
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                
                {team.dropped.length > 0 && (
                  <div className="flex flex-wrap gap-1 items-start">
                    <span className="text-xs font-semibold text-rose-600 dark:text-rose-500 py-1 mr-1 uppercase tracking-wider text-[10px] w-28 shrink-0">{isComplete ? "Dropped" : "Requested drop"}</span>
                    <div className="flex flex-wrap gap-1 flex-1">
                      {team.dropped.map((asset, i) => (
                        <span key={`drop-${i}`} className="inline-flex items-center text-xs px-2 py-1 bg-rose-500/10 border border-rose-500/20 text-foreground rounded-md whitespace-normal break-words text-left max-w-full opacity-80">
                          {asset.kind === "DRAFT_PICK" 
                            ? `${asset.season || "Unknown season"} Round ${asset.round || "Unknown"} Pick${asset.originalTeamName || asset.originalProviderTeamId ? ` (${asset.originalTeamName || asset.originalProviderTeamId})` : ''}`
                            : asset.displayName || `Player ${asset.providerPlayerId || "unknown"}`
                          }
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        
        {!isComplete && (
          <div className="pt-1">
            <p className="text-xs text-muted-foreground italic">
              {isFailed
                ? "Claim failed; no completed acquisition/release."
                : "Not completed; listed moves were not confirmed."}
            </p>
          </div>
        )}
      </div>
      
      {transaction.warnings && transaction.warnings.length > 0 && (
         <div className="px-4 pb-3">
           {transaction.warnings.map((w, i) => (
             <p key={i} className="text-xs text-warning">{w}</p>
           ))}
         </div>
      )}

      <button 
        type="button" 
        aria-expanded={expanded} 
        aria-controls={detailsId} 
        onClick={() => setExpanded(!expanded)} 
        data-testid={`expand-transaction-${transaction.id}`}
        className="w-full flex justify-between items-center px-4 py-3 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/30 border-t border-border/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <span>{expanded ? "Hide" : "Show"} transaction details</span><ChevronDown className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>

      {expanded && (
        <div id={detailsId} className="p-4 border-t border-border/50 bg-muted/5 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <StatsGuyCredit />
            <div className="text-right text-xs text-muted-foreground shrink-0">
              <p>Transaction ID: {transaction.id}</p>
              {transaction.type === "UNKNOWN" && transaction.providerType && (
                <p>Raw type: {transaction.providerType}</p>
              )}
              {displayDate !== "Unavailable" && (
                <p>{displayDate} {displayTime}</p>
              )}
            </div>
          </div>
          <div className={`grid grid-cols-1 gap-6`}>
            {transaction.teams.map((team, idx) => (
              <section key={`${team.providerTeamId}:${idx}`} className="border border-border/50 rounded-lg bg-card overflow-hidden">
                <h4 className="px-3 py-2 text-sm font-bold bg-muted/30 border-b border-border/50">
                  {team.teamName || overview.teams.find(t => t.id === team.teamId)?.name || `Team ${team.providerTeamId}`}
                </h4>
                <div className="p-0">
                  {team.added.length > 0 && (
                    <>
                      <h5 className="px-3 py-1.5 text-[10px] uppercase font-bold tracking-wider text-emerald-600 dark:text-emerald-500 border-b border-border/30 bg-emerald-500/5">{isComplete ? "Added" : "Requested add"}</h5>
                      <div className="divide-y divide-border/30">
                        {team.added.map((asset, i) => <AssetRow key={i} asset={asset} />)}
                      </div>
                    </>
                  )}
                  
                  {team.dropped.length > 0 && (
                    <>
                      <h5 className="px-3 py-1.5 text-[10px] uppercase font-bold tracking-wider text-rose-600 dark:text-rose-500 border-y border-border/30 bg-rose-500/5 mt-3">{isComplete ? "Dropped" : "Requested drop"}</h5>
                      <div className="divide-y divide-border/30">
                        {team.dropped.map((asset, i) => <AssetRow key={i} asset={asset} />)}
                      </div>
                    </>
                  )}

                  {team.added.length === 0 && team.dropped.length === 0 && (
                    <p className="px-3 py-3 text-xs text-muted-foreground">No player movements recorded.</p>
                  )}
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
