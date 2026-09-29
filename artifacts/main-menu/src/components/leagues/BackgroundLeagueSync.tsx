import { useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetBackgroundLeagueSync,
  useRequestBackgroundLeagueSync,
  getGetBackgroundLeagueSyncQueryKey,
  getGetLeagueOverviewQueryKey,
  getGetLeagueQueryKey,
  getGetLeagueSettingsQueryKey,
  getGetLeagueMarketValuesQueryKey,
  getGetPowerRankingsQueryKey,
  getGetRankingsBaselineQueryKey,
  getListLeagueTeamsQueryKey,
  getListLeaguesQueryKey,
  type BackgroundSyncResponse,
} from "@workspace/api-client-react";
import { userQueryKey } from "@/lib/query-keys";
import { getApiErrorMessage } from "@/lib/api-errors";

// This shell survives league route changes. Keep admission across StrictMode's
// effect replay as well; the server remains the authority across tabs/processes.
const admittedUsers = new Set<string>();

export function BackgroundLeagueSync() {
  const [location] = useLocation();
  const { isLoaded, userId } = useAuth();
  const active = location === "/leagues" || location.startsWith("/leagues/");
  const queryClient = useQueryClient();
  const identity = useRef({ active, userId });
  identity.current = { active, userId };
  const [requestError, setRequestError] = useState<string | null>(null);
  const observed = useRef(new Map<string, string>());
  const previousIdentity = useRef(userId);
  if (previousIdentity.current !== userId) {
    observed.current.clear();
    previousIdentity.current = userId;
  }
  const admission = useRequestBackgroundLeagueSync();
  const { mutateAsync } = admission;
  const statusKey = userQueryKey(userId, getGetBackgroundLeagueSyncQueryKey());
  const status = useGetBackgroundLeagueSync({
    query: {
      queryKey: statusKey,
      enabled: active && isLoaded && !!userId,
      refetchInterval: query => {
        const data = query.state.data;
        return data?.market.running || data?.leagues.some(league =>
          ["SYNC_STARTED", "SYNC_ALREADY_RUNNING"].includes(league.sleeper.state) ||
          league.sleeper.lastAttempt?.status === "RUNNING" ||
          ["SYNC_STARTED", "SYNC_ALREADY_RUNNING"].includes(league.statsguy.state))
          ? 2000 : false;
      },
    },
  });

  // Remember running attempt IDs, and refresh only the data affected by a
  // transition to a successful snapshot (never replace good data on failure).
  useEffect(() => {
    if (!active || !userId || !status.data) return;
    const refresh = (leagueId: string, market: boolean) => {
      const keys = market
        ? [getGetLeagueOverviewQueryKey(leagueId), getGetLeagueMarketValuesQueryKey(leagueId), getGetPowerRankingsQueryKey(leagueId)]
        : [getGetLeagueOverviewQueryKey(leagueId), getGetLeagueQueryKey(leagueId),
          getGetLeagueSettingsQueryKey(leagueId), getListLeagueTeamsQueryKey(leagueId),
          getGetPowerRankingsQueryKey(leagueId), getGetLeagueMarketValuesQueryKey(leagueId)];
      for (const key of keys) void queryClient.invalidateQueries({ queryKey: userQueryKey(userId, key), exact: true });
    };
    const check = (key: string, attempt: { id: string; status: string } | null, onSuccess: () => void) => {
      if (!attempt) return;
      const previous = observed.current.get(key);
      if (attempt.status === "RUNNING") observed.current.set(key, attempt.id);
      else if (previous === attempt.id || (previous?.startsWith("pending:") &&
        attempt.id !== previous.slice("pending:".length))) {
        observed.current.delete(key);
        if (attempt.status === "SUCCESS") onSuccess();
      }
    };
    for (const league of status.data.leagues) {
      check(`sleeper:${league.leagueId}`, league.sleeper.lastAttempt, () => {
        refresh(league.leagueId, false);
        void queryClient.invalidateQueries({ queryKey: userQueryKey(userId, getListLeaguesQueryKey()), exact: true });
      });
    }
    check("market", status.data.market.lastAttempt, () => {
      for (const league of status.data!.leagues) refresh(league.leagueId, true);
      // The public rankings baseline is keyed by scoring format rather than
      // user; all cached format variants consume this provider snapshot.
      void queryClient.invalidateQueries({ queryKey: getGetRankingsBaselineQueryKey() });
    });
  }, [active, userId, status.data, queryClient]);

  useEffect(() => {
    if (!active || !isLoaded || !userId) {
      // Deliberately do not clear on effect cleanup: StrictMode replays it.
      if (!active) admittedUsers.clear();
      observed.current.clear();
      setRequestError(null);
      return;
    }
    if (admittedUsers.has(userId)) return;
    admittedUsers.add(userId);
    void mutateAsync({ data: {} }).then(response => {
      if (identity.current.userId !== userId || !identity.current.active) return;
      for (const league of response.leagues) {
        if (["SYNC_STARTED", "SYNC_ALREADY_RUNNING"].includes(league.sleeper.state))
          observed.current.set(`sleeper:${league.leagueId}`,
            league.sleeper.lastAttempt?.status === "RUNNING" ? league.sleeper.lastAttempt.id
              : `pending:${league.sleeper.lastAttempt?.id ?? ""}`);
      }
      if (response.market.running)
        observed.current.set("market",
          response.market.lastAttempt?.status === "RUNNING" ? response.market.lastAttempt.id
            : `pending:${response.market.lastAttempt?.id ?? ""}`);
      void queryClient.invalidateQueries({ queryKey: userQueryKey(userId, getGetBackgroundLeagueSyncQueryKey()), exact: true });
    }).catch(error => {
      if (identity.current.userId === userId && identity.current.active)
        setRequestError(getApiErrorMessage(error, "Automatic sync could not start. Your saved data is still available."));
    });
  }, [active, isLoaded, userId, mutateAsync, queryClient]);

  const retry = () => {
    if (!userId || admission.isPending) return;
    setRequestError(null);
    // A retry is an explicit new admission; backend cooldowns still apply.
    void mutateAsync({ data: {} }).then(response => {
      if (identity.current.userId !== userId || !identity.current.active) return;
      for (const league of response.leagues)
        if (["SYNC_STARTED", "SYNC_ALREADY_RUNNING"].includes(league.sleeper.state))
          observed.current.set(`sleeper:${league.leagueId}`,
            league.sleeper.lastAttempt?.status === "RUNNING" ? league.sleeper.lastAttempt.id
              : `pending:${league.sleeper.lastAttempt?.id ?? ""}`);
      if (response.market.running) observed.current.set("market",
        response.market.lastAttempt?.status === "RUNNING" ? response.market.lastAttempt.id
          : `pending:${response.market.lastAttempt?.id ?? ""}`);
      void queryClient.invalidateQueries({ queryKey: statusKey, exact: true });
    }).catch(error => {
      if (identity.current.userId === userId && identity.current.active)
        setRequestError(getApiErrorMessage(error, "Could not retry sync."));
    });
  };
  if (!active || !isLoaded || !userId) return null;
  const data: BackgroundSyncResponse | undefined = status.data;
  const runningSleeper = data?.leagues.some(l =>
    ["SYNC_STARTED", "SYNC_ALREADY_RUNNING"].includes(l.sleeper.state) || l.sleeper.lastAttempt?.status === "RUNNING");
  const runningMarket = data?.market.running;
  const failedSleeper = data?.leagues.some(l => l.sleeper.lastAttempt?.status === "FAILED" || l.sleeper.lastAttempt?.status === "PARTIAL");
  const failedMarket = data?.market.lastAttempt?.status === "FAILED";
  const failed = failedSleeper || failedMarket;
  const empty = data?.leagues.some(l => !l.sleeper.lastSuccessfulAt);
  const warning = requestError || (status.isError ? getApiErrorMessage(status.error, "Could not check sync status.") : null);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-2 text-xs text-muted-foreground" data-testid="status-league-background-sync" role="status">
      {runningSleeper ? "Updating league data…" : runningMarket ? "Updating market values…" :
        failedMarket ? "Market refresh failed; showing last saved values." :
        failedSleeper ? "League refresh failed; showing last saved data." :
        warning ? "Sync needs attention; showing last saved data." :
        !data ? "Checking league data…" :
        empty ? "Preparing league data…" : "League data up to date"}
      {(warning || failed) && <>
        {warning && <span className="ml-2 text-destructive" role="alert">{warning}</span>}
        <button type="button" data-testid="button-retry-background-sync" className="ml-2 underline text-foreground"
          disabled={admission.isPending} onClick={retry}>Retry sync</button>
      </>}
    </div>
  );
}