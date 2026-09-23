import React, { useEffect, useRef, useState } from "react";
import {
  useGetPowerRankings,
  useSyncLeagueMarketValues,
  getGetPowerRankingsQueryKey,
  getGetLeagueMarketValuesQueryKey,
  getGetLeagueOverviewQueryKey,
  LeagueOverview,
  MarketValueMetadata,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/react";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { userQueryKey } from "@/lib/query-keys";
import { AlertCircle, RefreshCw, XCircle } from "lucide-react";
import { getApiErrorMessage } from "@/lib/api-errors";

import { useMarketValueCooldown } from "./power-rankings/useMarketValueCooldown";
import { PowerRankingsReadiness } from "./power-rankings/PowerRankingsReadiness";
import { SelectedTeamAnalysis } from "./power-rankings/SelectedTeamAnalysis";
import { RankingsTable } from "./power-rankings/RankingsTable";
import { UpgradePrompt, useEntitlements } from "@workspace/access";
import { MethodologyPanel } from "./power-rankings/MethodologyPanel";
import { MarketValueCoverageInfo } from "./power-rankings/MarketValueCoverageInfo";

const MARKET_VALUE_FORMAT_LABELS: Record<string, string> = {
  non_sf_redraft: "Non-Superflex Redraft",
  sf_redraft: "Superflex Redraft",
  non_sf_dynasty: "Non-Superflex Dynasty",
  sf_dynasty: "Superflex Dynasty",
};

function formatMarketValueFormat(format: string) {
  return MARKET_VALUE_FORMAT_LABELS[format] ?? format;
}

/**
 * Contextual, non-blocking Premium introduction. Hidden for members who
 * already have Premium or Founder access so entitled users are never asked to
 * upgrade to what they already have.
 */
function PremiumAside() {
  const { isPremium, isFounder, isLoading, isSignedIn, entitlements } = useEntitlements();

  if (isLoading || (isSignedIn && !entitlements) || isPremium || isFounder) return null;

  return (
    <div className="mt-12" data-testid="power-rankings-premium-entry">
      <UpgradePrompt
        variant="card"
        title="Advanced Power Rankings — Coming Soon"
        description="Premium is planned to add advanced rankings, historical context, and expanded league analytics. The complete basic rankings experience above remains free."
        href="/premium"
        ctaLabel="View Premium plans"
      />
    </div>
  );
}

export function LeaguePowerRankingsTab({ overview }: { overview: LeagueOverview }) {
  const leagueId = overview?.league?.id;
  const { userId, isLoaded } = useAuth();
  const queryClient = useQueryClient();

  const activeIdentityRef = useRef({ leagueId: leagueId ?? "", userId });
  activeIdentityRef.current = { leagueId: leagueId ?? "", userId };
  const mountedRef = useRef(false);
  const refreshInFlightRef = useRef<{
    token: symbol;
    leagueId: string;
    userId: string;
  } | null>(null);

  const { data: prResponse, isLoading, error, refetch } = useGetPowerRankings(leagueId ?? "", {
    query: {
      enabled: isLoaded && !!userId && !!leagueId,
      queryKey: userQueryKey(userId, getGetPowerRankingsQueryKey(leagueId ?? "")),
    },
  });

  const syncMarketValues = useSyncLeagueMarketValues();
  const [refreshActive, setRefreshActive] = useState(false);
  const [syncError, setSyncError] = useState<any>(null);
  const [lastRefreshResponse, setLastRefreshResponse] = useState<{
    response: MarketValueMetadata;
    requestedAt: number;
    leagueId: string;
    userId: string;
  } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    syncMarketValues.reset?.();
    setSyncError(null);
    refreshInFlightRef.current = null;
    setRefreshActive(false);
    setLastRefreshResponse(null);
  }, [leagueId, userId]);

  const isCurrentRequest = (requestIdentity: {
    leagueId: string;
    userId: string;
  }) =>
    mountedRef.current &&
    activeIdentityRef.current.leagueId === requestIdentity.leagueId &&
    activeIdentityRef.current.userId === requestIdentity.userId;

  const handleSync = async () => {
    if (
      !isLoaded ||
      !userId ||
      !leagueId ||
      syncMarketValues.isPending ||
      refreshInFlightRef.current
    ) return;
    const requestIdentity = { leagueId: leagueId ?? "", userId };
    const requestToken = Symbol("market-value-refresh");
    refreshInFlightRef.current = { ...requestIdentity, token: requestToken };
    setRefreshActive(true);
    setSyncError(null);
    try {
      const response = await syncMarketValues.mutateAsync({ leagueId: leagueId ?? "", data: {} });
      if (isCurrentRequest(requestIdentity)) {
        setLastRefreshResponse({
          response,
          requestedAt: Date.now(),
          ...requestIdentity,
        });
      }
    } catch (e) {
      if (isCurrentRequest(requestIdentity)) {
        setSyncError(e);
      }
    } finally {
      try {
        if (!isCurrentRequest(requestIdentity)) return;
        await queryClient.invalidateQueries({
          queryKey: userQueryKey(userId, getGetPowerRankingsQueryKey(leagueId ?? "")),
          exact: true,
        });
        if (!isCurrentRequest(requestIdentity)) return;
        await queryClient.invalidateQueries({
          queryKey: userQueryKey(userId, getGetLeagueMarketValuesQueryKey(leagueId ?? "")),
          exact: true,
        });
        if (!isCurrentRequest(requestIdentity)) return;
        await queryClient.invalidateQueries({
          queryKey: userQueryKey(userId, getGetLeagueOverviewQueryKey(leagueId ?? "")),
          exact: true,
        });
      } finally {
        if (refreshInFlightRef.current?.token === requestToken) {
          refreshInFlightRef.current = null;
          if (isCurrentRequest(requestIdentity)) setRefreshActive(false);
        }
      }
    }
  };

  const marketValues = prResponse?.marketValues;
  const marketValueContext = marketValues?.context;
  const refreshResponse =
    lastRefreshResponse?.leagueId === leagueId &&
    lastRefreshResponse.userId === userId
      ? lastRefreshResponse.response
      : null;
  const latestAttempt = marketValues?.latestAttempt;
  const refreshAttempt =
    refreshResponse?.latestAttempt ?? refreshResponse?.latestFailure;
  const cooldownAttempt = refreshAttempt ?? latestAttempt;
  const providerRequestMade =
    refreshResponse
      ? refreshResponse.status !== "UNSUPPORTED" && refreshResponse.context !== null
      : marketValues?.status !== "UNSUPPORTED" && marketValues?.context !== null;

  const isSyncPending = syncMarketValues.isPending || refreshActive;
  const cooldownSeconds = useMarketValueCooldown(
    cooldownAttempt,
    syncError,
    `${leagueId}-${userId}`,
    { providerRequestMade },
  );

  if (!leagueId) {
    return (
      <div className="rounded-lg border border-border/50 bg-card p-12 text-center shadow-sm">
        <AlertCircle className="h-8 w-8 mx-auto mb-3 text-muted-foreground/60" />
        <h3 className="text-lg font-semibold text-foreground font-display">League Not Found</h3>
        <p className="text-sm text-muted-foreground mt-1.5 max-w-md mx-auto">
          No league identifier was provided.
        </p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading Power Rankings">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error && !prResponse) {
    return (
      <div className="rounded-md border border-destructive/40 bg-destructive/10 p-6 text-center text-destructive">
        <AlertCircle className="h-8 w-8 mx-auto mb-2" />
        <p className="font-semibold">Failed to load Power Rankings</p>
        <p className="text-sm mt-1">{getApiErrorMessage(error, "Please try again later.")}</p>
        <Button variant="outline" size="sm" onClick={() => refetch()} className="mt-4">
          Retry
        </Button>
      </div>
    );
  }

  if (!prResponse) {
    return (
      <div className="rounded-lg border border-border/50 bg-card p-12 text-center shadow-sm">
        <AlertCircle className="h-8 w-8 mx-auto mb-3 text-muted-foreground/60" />
        <h3 className="text-lg font-semibold text-foreground font-display">Calculation Unavailable</h3>
        <p className="text-sm text-muted-foreground mt-1.5 max-w-md mx-auto">
          Power rankings calculation is not yet available for this league. Please ensure the league has synced.
        </p>
      </div>
    );
  }

  if (prResponse.rankings.length === 0) {
    return (
      <div className="rounded-lg border border-border/50 bg-card p-12 text-center shadow-sm">
        <AlertCircle className="h-8 w-8 mx-auto mb-3 text-muted-foreground/60" />
        <h3 className="text-lg font-semibold text-foreground font-display">No Rankings Generated</h3>
        <p className="text-sm text-muted-foreground mt-1.5 max-w-md mx-auto">
          Power rankings were generated, but no teams were ranked.
        </p>
      </div>
    );
  }

  const isReady = prResponse.status === "READY";
  const isPartial = prResponse.status === "PARTIAL";
  const isLeagueStale = overview.league.sync?.isStale;
  const isMarketStale = marketValues?.isStale ?? false;
  const isCalculationStale = prResponse.freshness.isStale;
  const latestLeagueAttempt = overview.league.sync?.lastAttempt;
  const isLeagueFailed = latestLeagueAttempt?.status === "FAILED";
  const calculationFailedAttempt = prResponse.freshness.latestFailedAttempt;
  const isCalculationFailure = calculationFailedAttempt?.status === "FAILED";
  const refreshFailed =
    refreshResponse?.status === "UNAVAILABLE" ||
    refreshAttempt?.status === "FAILED" ||
    refreshAttempt?.status === "PARTIAL";
  const historicalMarketFailure = marketValues?.latestFailure;
  const latestMarketFailure =
    historicalMarketFailure &&
    latestAttempt &&
    (historicalMarketFailure.id === latestAttempt.id ||
      new Date(historicalMarketFailure.startedAt).getTime() ===
        new Date(latestAttempt.startedAt).getTime()) &&
    (latestAttempt.status === "FAILED" || latestAttempt.status === "PARTIAL");

  const cooldownMinutes = Math.ceil(cooldownSeconds / 60);

  const selectedTeamId = overview.league.access?.selectedTeamId || overview.league.access?.selectedTeam?.id;
  const selectedTeam = selectedTeamId ? prResponse.rankings.find(t => t.teamId === selectedTeamId) : null;

  return (
    <div className="space-y-6 pb-16">
      
      {/* COMPACT DATA-FIRST HEADER */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-border/50 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <h2 className="text-2xl font-display font-bold text-foreground tracking-tight">
              {overview.league.name} <span className="text-muted-foreground font-normal ml-1 tracking-normal">{overview.league.season} Power Rankings</span>
            </h2>
            <Badge variant="outline" className="bg-transparent text-[10px] py-0 px-1.5 uppercase font-mono border-border/50 text-muted-foreground ml-1">v{prResponse.calculationVersion}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Your team: <span className="text-foreground">{selectedTeam?.teamName ?? "No ranked team selected"}</span>
          </p>
          
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-3 text-xs">
             <div className="flex items-center gap-1.5">
               <span className="text-muted-foreground font-semibold uppercase tracking-wider text-[10px]">Calculation Input</span>
               <span className="text-foreground font-medium">
                 {prResponse.freshness.lastSuccessfulSyncAt ? new Date(prResponse.freshness.lastSuccessfulSyncAt).toLocaleString() : "Never"}
               </span>
             </div>

             <div className="flex items-center gap-1.5 border-l border-border/50 pl-5">
               <span className={`w-1.5 h-1.5 rounded-full ${isLeagueStale ? 'bg-warning' : 'bg-green-500'}`} />
               <span className="text-muted-foreground font-semibold uppercase tracking-wider text-[10px]">League Sync</span>
               <span className={isLeagueStale ? "text-warning font-semibold" : "text-foreground font-medium"}>
                 {overview.league.sync?.lastSuccessfulSyncAt ? new Date(overview.league.sync.lastSuccessfulSyncAt).toLocaleString() : "Never"}
                 {isLeagueStale && " (Stale)"}
               </span>
             </div>

             <div className="flex items-center gap-1.5 border-l border-border/50 pl-5">
               <span className={`w-1.5 h-1.5 rounded-full ${isMarketStale ? 'bg-warning' : 'bg-primary'}`} />
               <span className="text-muted-foreground font-semibold uppercase tracking-wider text-[10px]">Stats Guy Values</span>
               <span className={isMarketStale ? "text-warning font-semibold" : "text-foreground font-medium"}>
                 {marketValues?.providerValueAsOf ? new Date(marketValues.providerValueAsOf).toLocaleString() : "Unknown"}
                 {isMarketStale && " (Stale)"}
               </span>
             </div>

             {marketValueContext?.format && (
               <div className="flex items-center gap-1.5 border-l border-border/50 pl-5">
                 <span className="text-muted-foreground font-semibold uppercase tracking-wider text-[10px]">Format</span>
                  <span className="text-foreground font-medium">
                    {formatMarketValueFormat(marketValueContext.format)}
                  </span>
               </div>
             )}
             <div className="text-muted-foreground">
               <span>Market value retrieval:</span> {marketValues?.retrievedAt ? new Date(marketValues.retrievedAt).toLocaleString() : "Never"}
             </div>
          </div>

          {(isCalculationFailure || isLeagueFailed || latestMarketFailure || refreshFailed || historicalMarketFailure || syncError || error) && (
            <div className="flex flex-col gap-1.5 mt-3">
              {isCalculationFailure && (
                <p className="text-xs text-destructive flex items-center gap-1.5 font-medium bg-destructive/10 px-2 py-1 rounded w-fit">
                  <XCircle className="h-3.5 w-3.5 shrink-0" /> Calculation input sync failed: {calculationFailedAttempt?.error || "Unknown error"}
                </p>
              )}
              {isLeagueFailed && (
                <p className="text-xs text-destructive flex items-center gap-1.5 font-medium bg-destructive/10 px-2 py-1 rounded w-fit">
                  <XCircle className="h-3.5 w-3.5 shrink-0" /> Latest league sync failed: {latestLeagueAttempt?.error || "Unknown error"}
                </p>
              )}
              {latestMarketFailure && (
                <p className="text-xs text-destructive flex items-center gap-1.5 font-medium bg-destructive/10 px-2 py-1 rounded w-fit">
                  <XCircle className="h-3.5 w-3.5 shrink-0" /> Latest market value refresh failed: {historicalMarketFailure?.error || "Unknown error"}
                </p>
              )}
              {historicalMarketFailure && !latestMarketFailure && (
                <p className="text-xs text-muted-foreground flex items-center gap-1.5 bg-muted/50 px-2 py-1 rounded w-fit">
                  <XCircle className="h-3.5 w-3.5 shrink-0" /> Past market value refresh failed: {historicalMarketFailure.error || "Unknown error"}
                </p>
              )}
              {refreshFailed && (
                <p role="alert" className="text-xs text-destructive flex items-center gap-1.5 font-medium bg-destructive/10 px-2 py-1 rounded w-fit">
                  <XCircle className="h-3.5 w-3.5 shrink-0" /> Refresh {refreshAttempt?.status === "PARTIAL" ? "partially completed" : "failed"}: {refreshAttempt?.error || refreshAttempt?.warnings?.join(" ") || "No new market values were applied."} The displayed calculation remains unchanged until the read query refetches.
                </p>
              )}
              {syncError && (
                 <p role="alert" className="text-xs text-destructive flex items-center gap-1.5 font-medium bg-destructive/10 px-2 py-1 rounded w-fit">
                   <XCircle className="h-3.5 w-3.5 shrink-0" /> Sync Error: {getApiErrorMessage(syncError, "Unknown error")}
                 </p>
              )}
              {error && (
                <div role="alert" className="text-xs text-warning flex items-center gap-2 font-medium bg-warning/10 px-2 py-1 rounded w-fit">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>Could not refresh read query. Showing cached calculation data.</span>
                  <Button variant="outline" size="sm" onClick={() => void refetch()} className="h-6 text-[10px] px-2 py-0">Retry</Button>
                </div>
              )}
            </div>
          )}
        </div>
        
        <div className="shrink-0 flex flex-col lg:items-end gap-2.5">
          <Button 
            variant="outline" 
            size="sm" 
            onClick={handleSync} 
            disabled={isSyncPending || cooldownSeconds > 0}
            className="w-full lg:w-auto font-medium shadow-sm transition-all border-border/60 hover:bg-muted"
          >
            {isSyncPending ? (
              <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            {cooldownSeconds > 0 ? `Refresh in ${cooldownMinutes}m` : "Refresh Market Values"}
          </Button>
          <div className="text-[10px] text-muted-foreground font-medium w-full lg:w-auto lg:text-right">
            Market values provided by <a href="https://statsguyfantasy.com" target="_blank" rel="noreferrer" className="underline hover:text-foreground transition-colors font-semibold">Stats Guy Fantasy</a>
          </div>
        </div>
      </div>

      <PowerRankingsReadiness prResponse={prResponse} marketValues={marketValues} overview={overview} />

      {(isReady || isPartial) && (
         <div className="space-y-4">
           {isCalculationStale && isReady && (
             <div className="bg-warning/10 border border-warning/50 text-warning px-4 py-3 rounded-md text-sm font-medium flex items-start gap-2">
               <AlertCircle className="h-5 w-5 shrink-0" />
               <p>STALE DATA — Rankings shown are based on the last successful calculation.</p>
             </div>
           )}
           {refreshFailed && (
             <div className="bg-warning/10 border border-warning/50 text-warning px-4 py-3 rounded-md text-sm font-medium flex items-start gap-2">
               <AlertCircle className="h-5 w-5 shrink-0" />
               <p>Recent market-value refresh {refreshAttempt?.status === "PARTIAL" ? "was partial" : "failed"}; the displayed calculation may be stale until the read query succeeds.</p>
             </div>
           )}

           <RankingsTable 
             rankings={prResponse.rankings} 
             isReady={isReady} 
             isPartial={isPartial} 
             overview={overview} 
             selectedTeamId={selectedTeamId ?? null}
             configuration={prResponse.configuration}
           />

           {isReady && marketValues?.coverage && (
             <div className="mt-6 border-t border-border/50 pt-6">
                <h3 className="text-sm font-semibold mb-2">Market Value Coverage</h3>
                <MarketValueCoverageInfo coverage={marketValues.coverage} overview={overview} />
             </div>
           )}
         </div>
      )}

      {selectedTeam && (
        <SelectedTeamAnalysis team={selectedTeam} isReady={isReady} isPartial={!isReady} configuration={prResponse.configuration} />
      )}

      <MethodologyPanel configuration={prResponse.configuration} />

      <PremiumAside />
    </div>
  );
}
