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

// This shell survives all route changes. The server owns the UTC daily policy,
// concurrency lock, and retries; admission is only a non-blocking status check.
const admittedUsers = new Set<string>();

type GlobalMarket = BackgroundSyncResponse["market"] & {
  snapshotId?: string | null;
  valuesAsOf?: Record<string, string> | null;
  syncDate?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  lastError?: string | null;
  state?: string;
};

const marketSnapshot = (market: GlobalMarket) => market.snapshotId ?? market.lastSuccessfulAt ?? null;

// Invalidate *cached* current views, including inactive tabs and other leagues.
// Never invalidate saved ranking sets, their orders, or historical player reads.
export function isCurrentMarketQuery(key: readonly unknown[], userId: string): boolean {
  const scoped = key[0] === "clerk-user" && key[1] === userId;
  const path = key[scoped ? 2 : 0];
  if (typeof path !== "string") return false;
  if (path === getGetRankingsBaselineQueryKey()[0]) return key[0] !== "clerk-user" || scoped;
  return scoped && /^\/api\/leagues\/[^/]+\/(overview|market-values|power-rankings|teams)(?:\/|$)/.test(path);
}

export function BackgroundLeagueSync() {
  const [location] = useLocation();
  const { isLoaded, userId } = useAuth();
  const active = location === "/leagues" || location.startsWith("/leagues/");
  const queryClient = useQueryClient();
  const identity = useRef({ userId });
  identity.current = { userId };
  const [requestError, setRequestError] = useState<string | null>(null);
  const observed = useRef(new Map<string, string>());
  const observedSnapshot = useRef<string | null>(null);
  const retryDeadline = useRef<{ key: string; at: number } | null>(null);
  const previousIdentity = useRef(userId);
  if (previousIdentity.current !== userId) {
    observed.current.clear();
    observedSnapshot.current = null;
    retryDeadline.current = null;
    previousIdentity.current = userId;
  }
  const admission = useRequestBackgroundLeagueSync();
  const { mutateAsync } = admission;
  const statusKey = userQueryKey(userId, getGetBackgroundLeagueSyncQueryKey());
  const status = useGetBackgroundLeagueSync({
    query: {
      queryKey: statusKey,
      enabled: isLoaded && !!userId,
      refetchInterval: query => {
        const data = query.state.data as BackgroundSyncResponse | undefined;
        return data?.market.running || (active && data?.leagues.some(league =>
          ["SYNC_STARTED", "SYNC_ALREADY_RUNNING"].includes(league.sleeper.state) ||
          league.sleeper.lastAttempt?.status === "RUNNING"))
          ? 2000 : 30000;
      },
      refetchOnWindowFocus: true,
    },
  });

  // Remember running attempt IDs, and refresh only the data affected by a
  // transition to a successful snapshot (never replace good data on failure).
  useEffect(() => {
    if (!userId || !status.data) return;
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
    const version = marketSnapshot(status.data.market as GlobalMarket);
    if (version && observedSnapshot.current !== version) {
      observedSnapshot.current = version;
      void queryClient.invalidateQueries({
        predicate: query => isCurrentMarketQuery(query.queryKey, userId),
      });
    }
  }, [userId, status.data, queryClient]);

  useEffect(() => {
    if (!isLoaded || !userId) {
      // Deliberately do not clear on effect cleanup: StrictMode replays it.
      if (!userId) admittedUsers.clear();
      setRequestError(null);
      return;
    }
    if (admittedUsers.has(userId)) return;
    admittedUsers.add(userId);
    void mutateAsync({ data: {} }).then(response => {
      if (identity.current.userId !== userId) return;
      for (const league of response.leagues) {
        if (["SYNC_STARTED", "SYNC_ALREADY_RUNNING"].includes(league.sleeper.state))
          observed.current.set(`sleeper:${league.leagueId}`,
            league.sleeper.lastAttempt?.status === "RUNNING" ? league.sleeper.lastAttempt.id
              : `pending:${league.sleeper.lastAttempt?.id ?? ""}`);
      }
      void queryClient.invalidateQueries({ queryKey: userQueryKey(userId, getGetBackgroundLeagueSyncQueryKey()), exact: true });
    }).catch(error => {
      if (identity.current.userId === userId)
        setRequestError(getApiErrorMessage(error, "Automatic sync could not start. Your saved data is still available."));
    });
  }, [isLoaded, userId, mutateAsync, queryClient]);

  const retry = () => {
    if (!userId || admission.isPending) return;
    setRequestError(null);
    // A retry is an explicit new admission; backend cooldowns still apply.
    void mutateAsync({ data: {} }).then(response => {
      if (identity.current.userId !== userId) return;
      for (const league of response.leagues)
        if (["SYNC_STARTED", "SYNC_ALREADY_RUNNING"].includes(league.sleeper.state))
          observed.current.set(`sleeper:${league.leagueId}`,
            league.sleeper.lastAttempt?.status === "RUNNING" ? league.sleeper.lastAttempt.id
              : `pending:${league.sleeper.lastAttempt?.id ?? ""}`);
      void queryClient.invalidateQueries({ queryKey: statusKey, exact: true });
    }).catch(error => {
      if (identity.current.userId === userId)
        setRequestError(getApiErrorMessage(error, "Could not retry sync."));
    });
  };
  // A mounted session must cross the UTC boundary (or a failed-attempt backoff)
  // without a remount. GET polling detects remote versions; only this finite
  // deadline issues a new POST. Server policy still decides whether to admit.
  const marketState = status.data?.market as GlobalMarket | undefined;
  const retryAt = marketState?.retryAt;
  const syncDate = marketState?.syncDate;
  const running = marketState?.running;
  const attemptId = marketState?.lastAttempt?.id;
  useEffect(() => {
    if (!isLoaded || !userId || !marketState || running) return;
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const nextMidnight = Date.parse(`${today}T00:00:00.000Z`) + 86_400_000;
    const serverRetry = retryAt ? Date.parse(retryAt) : NaN;
    let deadline: number;
    if (syncDate === today) {
      deadline = nextMidnight;
    } else if (Number.isFinite(serverRetry) && serverRetry > now) {
      deadline = serverRetry;
    } else {
      // A GET may precede the mount admission or report a failed attempt with
      // no retry hint. Recheck conservatively, never on every 30s GET poll.
      const key = `${userId}:${syncDate ?? ""}:${attemptId ?? ""}:${retryAt ?? ""}`;
      if (retryDeadline.current?.key !== key)
        retryDeadline.current = { key, at: now + 5 * 60_000 };
      deadline = retryDeadline.current.at;
    }
    const timer = window.setTimeout(() => {
      if (identity.current.userId !== userId) return;
      retryDeadline.current = null;
      retry();
    }, Math.max(1000, Math.min(deadline - now, 2_147_483_647)));
    return () => window.clearTimeout(timer);
  // The retry function reads current render state; a new status observation is
  // the only reason to replace the deadline, not unrelated rerenders.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, userId, syncDate, retryAt, attemptId, running, !!marketState]);
  if (!isLoaded || !userId) return null;
  const data: BackgroundSyncResponse | undefined = status.data;
  const market = data?.market as GlobalMarket | undefined;
  const runningSleeper = data?.leagues.some(l =>
    ["SYNC_STARTED", "SYNC_ALREADY_RUNNING"].includes(l.sleeper.state) || l.sleeper.lastAttempt?.status === "RUNNING");
  const runningMarket = market?.running || market?.state === "SYNC_STARTED" || market?.state === "SYNC_ALREADY_RUNNING";
  const failedSleeper = data?.leagues.some(l => l.sleeper.lastAttempt?.status === "FAILED" || l.sleeper.lastAttempt?.status === "PARTIAL");
  const failedMarket = market?.lastAttempt?.status === "FAILED" &&
    (!market.lastSuccessfulAt || Date.parse(market.lastAttempt.startedAt) > Date.parse(market.lastSuccessfulAt));
  const failed = (active && failedSleeper) || failedMarket;
  const empty = data?.leagues.some(l => !l.sleeper.lastSuccessfulAt);
  const warning = requestError || (status.isError ? getApiErrorMessage(status.error, "Could not check sync status.") : null);
  const updatedAt = market?.lastSuccessfulAt && Number.isFinite(Date.parse(market.lastSuccessfulAt))
    ? new Date(market.lastSuccessfulAt).toLocaleString() : null;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-2 text-xs text-muted-foreground" data-testid="status-league-background-sync" role="status">
      {runningMarket ? "Updating StatsGuy market data…" :
        failedMarket ? `StatsGuy market data could not be refreshed. ${updatedAt ? "Using the last successful snapshot." : "No successful snapshot is available yet."}` :
        warning ? "StatsGuy market sync needs attention; saved data remains available." :
        !data ? "Checking StatsGuy market data…" :
        market?.syncDate === new Date().toISOString().slice(0, 10) ? "StatsGuy market data is current for today (UTC)." :
        "StatsGuy market data is awaiting today's UTC refresh."}
      {updatedAt && <span data-testid="text-statsguy-last-updated" className="ml-2">Last updated: {updatedAt}</span>}
      {active && runningSleeper && <span className="ml-2">Updating league data…</span>}
      {active && !runningSleeper && failedSleeper && <span className="ml-2">League refresh failed; showing last saved data.</span>}
      {active && empty && !runningSleeper && <span className="ml-2">Preparing league data…</span>}
      {(warning || failed) && <>
        {warning && <span className="ml-2 text-destructive" role="alert">{warning}</span>}
        <button type="button" data-testid="button-retry-background-sync" className="ml-2 underline text-foreground"
          disabled={admission.isPending} onClick={retry}>Retry sync</button>
      </>}
    </div>
  );
}