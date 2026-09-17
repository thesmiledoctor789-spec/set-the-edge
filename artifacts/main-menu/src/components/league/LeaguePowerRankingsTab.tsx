import React, { useEffect, useRef, useState } from "react";
import {
  useGetPowerRankings,
  useSyncLeagueMarketValues,
  getGetPowerRankingsQueryKey,
  getGetLeagueMarketValuesQueryKey,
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
import { MethodologyPanel } from "./power-rankings/MethodologyPanel";
import { MarketValueCoverageInfo } from "./power-rankings/MarketValueCoverageInfo";

export function LeaguePowerRankingsTab({ overview }: { overview: LeagueOverview }) {
  const leagueId = overview.league.id;
  const { userId, isLoaded } = useAuth();
  const queryClient = useQueryClient();

  const activeIdentityRef = useRef({ leagueId, userId });
  activeIdentityRef.current = { leagueId, userId };
  const mountedRef = useRef(false);
  const refreshInFlightRef = useRef<{
    token: symbol;
    leagueId: string;
    userId: string;
  } | null>(null);

  const { data: prResponse, isLoading, error, refetch } = useGetPowerRankings(leagueId, {
    query: {
      enabled: isLoaded && !!userId && !!leagueId,
      queryKey: userQueryKey(userId, getGetPowerRankingsQueryKey(leagueId)),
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
    const requestIdentity = { leagueId, userId };
    const requestToken = Symbol("market-value-refresh");
    refreshInFlightRef.current = { ...requestIdentity, token: requestToken };
    setRefreshActive(true);
    setSyncError(null);
    try {
      const response = await syncMarketValues.mutateAsync({ leagueId, data: {} });
      if (isCurrentRequest(requestIdentity)) {
        // The refresh response describes the attempted provider run.  It is
        // not a calculation response and must never be merged into the
        // currently displayed calculation's marketValues field.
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

        // Keep the calculation and the source metadata atomic.  The GET is
        // the only operation allowed to replace either; this merely asks it
        // to refetch after the provider attempt has been recorded.
        await queryClient.invalidateQueries({
          queryKey: userQueryKey(userId, getGetPowerRankingsQueryKey(leagueId)),
          exact: true,
        });
        if (!isCurrentRequest(requestIdentity)) return;
        await queryClient.invalidateQueries({
          queryKey: userQueryKey(userId, getGetLeagueMarketValuesQueryKey(leagueId)),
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

  const isSyncPending =
    syncMarketValues.isPending || refreshActive;
  const cooldownSeconds = useMarketValueCooldown(
    cooldownAttempt,
    syncError,
    `${leagueId}-${userId}`,
    { providerRequestMade },
  );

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

  if (!prResponse) return null;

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
  const isRedraftContext =
    marketValueContext?.format === "sf_redraft" ||
    marketValueContext?.format === "non_sf_redraft";

  const selectedTeamId = overview.league.access?.selectedTeamId;
  const selectedTeam = selectedTeamId ? prResponse.rankings.find(t => t.teamId === selectedTeamId) : null;

  return (
    <div className="space-y-8 pb-16">
      
      {/* HEADER & FRESHNESS */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 bg-card border rounded-lg p-5 shadow-sm">
        <div>
          <h2 className="text-xl font-display font-bold">
            Power Rankings <Badge variant="outline" className="ml-2 bg-transparent text-[10px] py-0 px-1.5 uppercase font-mono">v{prResponse.calculationVersion}</Badge>
          </h2>
          <p className="text-sm text-muted-foreground mt-1 max-w-xl">
            Power Score combines starting roster market value, record, points for, strength of schedule, points against, and bench market value.
          </p>
          
          <div className="flex flex-wrap gap-4 mt-4 text-xs">
             <div>
               <span className="text-muted-foreground">League data: </span>
               <span className="text-foreground font-medium">
                 {prResponse.freshness.lastSuccessfulSyncAt ? new Date(prResponse.freshness.lastSuccessfulSyncAt).toLocaleString() : "Never"}
               </span>
               <span className="ml-1 text-muted-foreground">(calculation input)</span>
             </div>
             <div>
               <span className="text-muted-foreground">League sync: </span>
               <span className={isLeagueStale ? "text-warning font-semibold" : "text-foreground font-medium"}>
                 {overview.league.sync?.lastSuccessfulSyncAt ? new Date(overview.league.sync.lastSuccessfulSyncAt).toLocaleString() : "Never"}
                 {isLeagueStale && " (Stale)"}
               </span>
             </div>
             <div>
               <span className="text-muted-foreground">Market values: </span>
               <span className={isMarketStale ? "text-warning font-semibold" : "text-foreground font-medium"}>
                 {marketValues?.providerValueAsOf ? new Date(marketValues.providerValueAsOf).toLocaleString() : "Unknown"}
                 {isMarketStale && " (Stale)"}
               </span>
               <span className="ml-1 text-muted-foreground">(provider value date)</span>
             </div>
             <div>
               <span className="text-muted-foreground">Market value retrieval: </span>
               <span className="text-foreground font-medium">
                 {marketValues?.lastSuccessfulRetrieval ? new Date(marketValues.lastSuccessfulRetrieval).toLocaleString() : "Never"}
               </span>
               <span className="ml-1 text-muted-foreground">(DraftIQu)</span>
             </div>
             {marketValueContext?.format && (
               <div>
                 <span className="text-muted-foreground">Value format: </span>
                 <span className="text-foreground font-medium">{marketValueContext.format}</span>
               </div>
             )}
          </div>
          {isRedraftContext && (
            <p className="text-xs text-muted-foreground mt-2">
              Redraft values may be frozen during the offseason; a frozen value is not automatically a refresh failure.
            </p>
          )}

          {isCalculationFailure && (
            <p className="text-xs text-destructive mt-2 flex items-center gap-1 font-medium bg-destructive/10 px-2 py-1 rounded w-fit">
              <XCircle className="h-3.5 w-3.5 shrink-0" /> Calculation input sync failed: {calculationFailedAttempt.error || "Unknown error"} <span className="font-normal">(calculation input metadata)</span>
            </p>
          )}
          
          {isLeagueFailed && (
            <p className="text-xs text-destructive mt-2 flex items-center gap-1 font-medium bg-destructive/10 px-2 py-1 rounded w-fit">
               <XCircle className="h-3.5 w-3.5 shrink-0" /> Latest league sync failed: {latestLeagueAttempt.error || "Unknown error"}
            </p>
          )}
          {latestMarketFailure && (
            <p className="text-xs text-destructive mt-2 flex items-center gap-1 font-medium bg-destructive/10 px-2 py-1 rounded w-fit">
               <XCircle className="h-3.5 w-3.5 shrink-0" /> Latest market value refresh failed: {historicalMarketFailure?.error || "Unknown error"}
            </p>
          )}
          {historicalMarketFailure && !latestMarketFailure && (
            <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1 bg-muted/50 px-2 py-1 rounded w-fit">
              <XCircle className="h-3.5 w-3.5 shrink-0" /> Past market value refresh failed: {historicalMarketFailure.error || "Unknown error"} (the latest attempt is not this failure)
            </p>
          )}
          {refreshFailed && (
            <p role="alert" className="text-xs text-destructive mt-2 flex items-center gap-1 font-medium bg-destructive/10 px-2 py-1 rounded w-fit">
              <XCircle className="h-3.5 w-3.5 shrink-0" /> Refresh {refreshAttempt?.status === "PARTIAL" ? "partially completed" : "failed"}: {refreshAttempt?.error || refreshAttempt?.warnings?.join(" ") || "No new market values were applied."} The displayed calculation remains unchanged until the read query refetches. <span className="font-normal">Attempted {lastRefreshResponse?.requestedAt ? new Date(lastRefreshResponse.requestedAt).toLocaleString() : "recently"}.</span>
            </p>
          )}
          {syncError && (
             <p role="alert" className="text-xs text-destructive mt-2 flex items-center gap-1 font-medium bg-destructive/10 px-2 py-1 rounded w-fit">
               <XCircle className="h-3.5 w-3.5 shrink-0" /> Sync Error: {getApiErrorMessage(syncError, "Unknown error")}
             </p>
          )}
          {error && (
            <div role="alert" className="text-xs text-warning mt-2 flex flex-wrap items-center gap-2 font-medium bg-warning/10 px-2 py-1 rounded w-fit">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>Could not refresh the Power Rankings read query. Showing cached calculation data.</span>
              <Button variant="outline" size="sm" onClick={() => void refetch()} className="h-7 px-2">
                Retry
              </Button>
            </div>
          )}
        </div>
        
        <div className="shrink-0 flex flex-col items-end">
          <Button 
            variant="outline" 
            size="sm" 
            onClick={handleSync} 
            disabled={isSyncPending || cooldownSeconds > 0}
            className="w-full md:w-auto font-medium shadow-sm"
          >
            {isSyncPending ? (
              <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            {cooldownSeconds > 0 ? `Refresh in ${cooldownMinutes}m` : "Refresh Market Values"}
          </Button>
        </div>
      </div>

      <PowerRankingsReadiness prResponse={prResponse} marketValues={marketValues} overview={overview} />

      {(isReady || isPartial) && selectedTeam && (
        <SelectedTeamAnalysis team={selectedTeam} isReady={isReady} isPartial={isPartial} />
      )}

      {(isReady || isPartial) && (
         <div className="space-y-4">
           {isCalculationStale && isReady && (
             <div className="bg-warning/10 border border-warning/50 text-warning px-4 py-3 rounded-md text-sm font-medium flex items-start gap-2">
               <AlertCircle className="h-5 w-5 shrink-0" />
               <p>CALCULATION STALE — STALE DATA — Rankings shown are based on the last successful calculation.</p>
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
             selectedTeamId={selectedTeamId}
             configuration={prResponse.configuration}
           />
           {isReady && marketValues?.coverage && (
             <div className="mt-6 border-t pt-6">
                <h3 className="text-sm font-semibold mb-2">Market Value Coverage</h3>
                <MarketValueCoverageInfo coverage={marketValues.coverage} overview={overview} />
             </div>
           )}
         </div>
      )}

      <MethodologyPanel configuration={prResponse.configuration} />

      <div className="text-center text-xs text-muted-foreground pt-8 border-t border-border/50">
        Player market values provided by <a href="https://statsguyfantasy.com" target="_blank" rel="noreferrer" className="underline hover:text-foreground transition-colors font-medium">Stats Guy Fantasy</a>.
      </div>
    </div>
  );
}