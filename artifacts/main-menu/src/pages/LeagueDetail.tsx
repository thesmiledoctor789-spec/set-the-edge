import { LeaguePlayers, useLeagueHubValues } from "@/components/league/LeaguePlayers";
import React from "react";
import { useLocation, useRoute } from "wouter";
import { 
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { useAuth } from "@clerk/react";
import {
  useGetLeagueOverview,
  useSelectLeagueTeam,
  useSyncLeague,
  type LeagueSyncResponse,
  type LeagueDetail,
  type LeagueOverview,
  LeagueTeam,
  getGetLeagueOverviewQueryKey,
  getGetLeagueQueryKey,
  getGetPowerRankingsQueryKey,
  getListLeagueTeamsQueryKey,
  getListLeaguesQueryKey,
  getGetLeagueSettingsQueryKey,
  getPowerRankings,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertCircle, RefreshCw, Loader2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { userQueryKey } from "@/lib/query-keys";
import { getApiErrorMessage } from "@/lib/api-errors";
import { LeagueOverviewTab } from "@/components/league/LeagueOverviewTab";
import { LeagueMatchupsTab } from "@/components/league/LeagueMatchupsTab";
import { LeagueRostersTab } from "@/components/league/LeagueRostersTab";
import { LeaguePowerRankingsTab } from "@/components/league/LeaguePowerRankingsTab";
import { LeagueTradesTab } from "@/components/league/LeagueTradesTab";
import { LeagueWaiversTab } from "@/components/league/LeagueWaiversTab";
import { LeagueLuckTab } from "@/components/league/LeagueLuckTab";
import { ValuesCredit } from "@/components/league/LeagueUi";
import { LeagueSelector } from "@/components/leagues/LeagueSelector";

const LEAGUE_TABS: Array<{ value: string; label: string }> = [
  { value: "overview", label: "Overview" },
  { value: "power-rankings", label: "Power Rankings" },
  { value: "luck", label: "Luck" },
  { value: "matchups", label: "Matchups" },
  { value: "rosters", label: "Rosters" },
  { value: "trades", label: "Trades" },
  { value: "waivers", label: "Waivers" },
];

const NO_TEAM_SELECTION = "__none__";
const KNOWN_LEAGUE_TABS = new Set([
  "overview",
  "matchups",
  "rosters",
  "power-rankings",
  "luck",
  "trades",
  "waivers",
]);

export function LeagueDetail() {
  const [match1, params1] = useRoute("/leagues/:id");
  const [match2, params2] = useRoute("/leagues/:id/:tab");
  const [, setLocation] = useLocation();
  const id = params2?.id || params1?.id || "";
  const activeTab = params2?.tab || "overview";
  const { userId, isLoaded } = useAuth();
  const queryClient = useQueryClient();
  const activeIdentityRef = useRef<{
    leagueId: string;
    userId: string | null | undefined;
  }>({
    leagueId: id,
    userId,
  });
  // Update during render so a promise that settles between a route render and
  // its effects cannot write the previous league's result into this view.
  activeIdentityRef.current = { leagueId: id, userId };
  const mountedRef = useRef(false);
  const syncInFlightRef = useRef<{
    leagueId: string;
    userId: string;
    token: symbol;
  } | null>(null);
  const teamSelectInFlightRef = useRef<{
    leagueId: string;
    userId: string;
    token: symbol;
  } | null>(null);

  const { data: overview, isLoading, error, refetch } = useGetLeagueOverview(id, {
    query: {
      enabled: isLoaded && !!userId && !!id,
      queryKey: userQueryKey(userId, getGetLeagueOverviewQueryKey(id)),
      // The league only changes on sync, and a sync refreshes this itself, so
      // coming back to the page shows what we already have right away.
      staleTime: 60_000,
    },
  });

  const league = overview?.league;

  // Load Power Rankings in the background as soon as the league is in, so the
  // tab opens without a spinner.
  const loadedLeagueId = overview?.league.id;
  useEffect(() => {
    if (!userId || !loadedLeagueId || loadedLeagueId !== id) return;
    void queryClient.prefetchQuery?.({
      queryKey: userQueryKey(userId, getGetPowerRankingsQueryKey(loadedLeagueId)),
      queryFn: ({ signal }) => getPowerRankings(loadedLeagueId, { signal }),
      staleTime: 60_000,
    });
  }, [queryClient, userId, loadedLeagueId, id]);

  // We can just use the teams from overview for the dialog
  const teamsData = overview ? { teams: overview.teams } : undefined;
  const isLoadingTeams = isLoading;
  const teamsError = error;
  const refetchTeams = refetch;
  const selectTeam = useSelectLeagueTeam();
  const syncLeague = useSyncLeague();

  const [isTeamDialogOpen, setIsTeamDialogOpen] = useState(false);
  const [draftSelectedTeamId, setDraftSelectedTeamId] = useState<string>("");
  const [teamError, setTeamError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncResponse, setSyncResponse] = useState<LeagueSyncResponse | null>(null);
  const syncResponseBaselineRef = useRef<LeagueDetail["sync"] | undefined>(undefined);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleTabChange = (tab: string) => {
    if (tab === "overview") setLocation(`/leagues/${id}`);
    else setLocation(`/leagues/${id}/${tab}`);
  };

  // Reset mutation state when the active account or league changes. The
  // account keying in LeagueAuthBoundary protects query caches; this also
  // prevents a prior league's sync response from flashing on the new route.
  useEffect(() => {
    syncLeague.reset?.();
    selectTeam.reset?.();
    setIsTeamDialogOpen(false);
    setDraftSelectedTeamId("");
    setTeamError(null);
    setSyncError(null);
    syncResponseBaselineRef.current = undefined;
    setSyncResponse(null);
    syncInFlightRef.current = null;
    teamSelectInFlightRef.current = null;
  }, [id, userId]);

  // Once a query refetch (including one from another actor) supplies newer
  // metadata, stop overlaying the mutation response on top of it. In tests
  // and other callers without a query-cache write, the baseline remains
  // unchanged and the completed response remains visible.
  useEffect(() => {
    if (
      syncResponse &&
      league &&
      league.sync !== syncResponseBaselineRef.current
    ) {
      syncResponseBaselineRef.current = undefined;
      setSyncResponse(null);
    }
  }, [league?.sync, syncResponse]);

  const isCurrentRequest = (requestIdentity: {
    leagueId: string;
    userId: string;
  }) =>
    mountedRef.current &&
    activeIdentityRef.current.leagueId === requestIdentity.leagueId &&
    activeIdentityRef.current.userId === requestIdentity.userId;

  const invalidateSyncQueries = async (requestIdentity: {
    leagueId: string;
    userId: string;
  }) => {
    if (!requestIdentity.userId || !isCurrentRequest(requestIdentity)) return;
    // Refresh everything the sync touched at once rather than one at a time.
    const { userId: owner, leagueId } = requestIdentity;
    await Promise.all(
      [
        getListLeaguesQueryKey(),
        getGetLeagueOverviewQueryKey(leagueId),
        getGetLeagueQueryKey(leagueId),
        getGetPowerRankingsQueryKey(leagueId),
        getListLeagueTeamsQueryKey(leagueId),
        getGetLeagueSettingsQueryKey(leagueId),
      ].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey: userQueryKey(owner, queryKey), exact: true }),
      ),
    );
  };

  const handleSync = async () => {
    if (
      !isLoaded ||
      !userId ||
      !id ||
      !league ||
      league.provider !== "sleeper" ||
      syncLeague.isPending ||
      syncInFlightRef.current
    ) return;
    const requestIdentity = { leagueId: id, userId };
    const requestToken = Symbol("league-sync");
    syncInFlightRef.current = { ...requestIdentity, token: requestToken };

    setSyncError(null);
    try {
      syncResponseBaselineRef.current = league.sync;
      const response = await syncLeague.mutateAsync({ leagueId: id });
      if (isCurrentRequest(requestIdentity)) {
        // The query cache is the source of truth after the mutation. This
        // lets a later authoritative GET replace the result instead of a
        // local response shadowing another actor's update indefinitely.
        if (queryClient.setQueryData) {
          queryClient.setQueryData<LeagueDetail>(
            userQueryKey(userId, getGetLeagueQueryKey(id)),
            (current) => (current ? { ...current, sync: response.sync } : current),
          );
          queryClient.setQueryData<LeagueOverview>(
            userQueryKey(userId, getGetLeagueOverviewQueryKey(id)),
            (current) => (current ? { ...current, league: { ...current.league, sync: response.sync } } : current),
          );
        }
        setSyncResponse(response);
      }
    } catch (e) {
      if (isCurrentRequest(requestIdentity)) {
        setSyncError(
          getApiErrorMessage(e, "We couldn't synchronize this Sleeper league. Please try again."),
        );
      }
    } finally {
      // FAILED runs are returned as HTTP 200, but rejected auth/provider
      // requests also settle here so account-scoped data is never left stale.
      try {
        if (isCurrentRequest(requestIdentity)) {
          await invalidateSyncQueries(requestIdentity);
        }
      } finally {
        if (syncInFlightRef.current?.token === requestToken) {
          syncInFlightRef.current = null;
        }
      }
    }
  };

  const hubValues = useLeagueHubValues(id, Boolean(isLoaded && userId && league));
  // A league that has gone stale refreshes itself quietly: no banner, no click.
  const autoSyncRef = useRef<{ leagueId: string; at: number } | null>(null);
  const staleNow = Boolean(league?.provider === "sleeper" && league?.sync?.isStale);
  useEffect(() => {
    if (!staleNow || !id || !isLoaded || !userId || syncLeague.isPending) return;
    const last = autoSyncRef.current;
    if (last && last.leagueId === id && Date.now() - last.at < 5 * 60_000) return;
    autoSyncRef.current = { leagueId: id, at: Date.now() };
    void handleSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staleNow, id, isLoaded, userId]);

  const handleSelectTeam = async () => {
    if (
      !isLoaded ||
      !draftSelectedTeamId ||
      !userId ||
      !id ||
      selectTeam.isPending ||
      teamSelectInFlightRef.current
    ) return;
    const requestIdentity = { leagueId: id, userId };
    const requestToken = Symbol("team-selection");
    teamSelectInFlightRef.current = { ...requestIdentity, token: requestToken };

    setTeamError(null);
    try {
      await selectTeam.mutateAsync({
        leagueId: requestIdentity.leagueId,
        data: {
          teamId:
            draftSelectedTeamId === NO_TEAM_SELECTION
              ? null
              : draftSelectedTeamId,
        },
      });
      if (!isCurrentRequest(requestIdentity)) return;

      // Invalidate generated detail/list/team keys, scoped to the account and
      // league that initiated this request. A late response must not affect
      // the account or league that is now active in this view.
      await queryClient.invalidateQueries({
        queryKey: userQueryKey(requestIdentity.userId, getGetLeagueOverviewQueryKey(requestIdentity.leagueId)),
        exact: true,
      });
      if (!isCurrentRequest(requestIdentity)) return;
      await queryClient.invalidateQueries({
        queryKey: userQueryKey(requestIdentity.userId, getGetLeagueQueryKey(requestIdentity.leagueId)),
        exact: true,
      });
      if (!isCurrentRequest(requestIdentity)) return;
      await queryClient.invalidateQueries({
        queryKey: userQueryKey(requestIdentity.userId, getListLeaguesQueryKey()),
        exact: true,
      });
      if (!isCurrentRequest(requestIdentity)) return;
      await queryClient.invalidateQueries({
        queryKey: userQueryKey(requestIdentity.userId, getListLeagueTeamsQueryKey(requestIdentity.leagueId)),
        exact: true,
      });
      if (!isCurrentRequest(requestIdentity)) return;
      setIsTeamDialogOpen(false);
      setDraftSelectedTeamId("");
    } catch (e) {
      if (isCurrentRequest(requestIdentity)) {
        setTeamError(
          getApiErrorMessage(e, "We couldn't save your team preference. Please try again."),
        );
      }
    } finally {
      if (teamSelectInFlightRef.current?.token === requestToken) {
        teamSelectInFlightRef.current = null;
      }
    }
  };

  const isOverviewForActiveLeague = !overview || overview.league.id === id;

  if (!KNOWN_LEAGUE_TABS.has(activeTab)) {
    return (
      <div className="container mx-auto py-16 max-w-3xl text-center">
        <h2 className="text-2xl font-bold mb-2">League tab not found</h2>
        <p className="text-muted-foreground">The requested league section doesn't exist.</p>
      </div>
    );
  }

  const status = error && typeof error === "object"
    ? (error as { status?: unknown }).status
    : undefined;
  const isHiddenLeagueError = status === 401 || status === 403 || status === 404;

  // A failed overview request can leave a stale result for another league in
  // the query cache. Do not keep showing the loading skeleton after failure.
  if (error && !isHiddenLeagueError && (!league || !isOverviewForActiveLeague)) {
    return (
      <div role="alert" className="container mx-auto max-w-3xl px-4 py-12">
        <h2 className="text-xl font-bold">Could not load this league</h2>
        <p className="mt-2 text-muted-foreground">The league request failed. Please try again.</p>
        <button type="button" className="mt-4 rounded-md border px-4 py-2 font-semibold" onClick={() => void refetch()}>
          Try again
        </button>
      </div>
    );
  }

  if ((isLoading || !isOverviewForActiveLeague) && !(error && isHiddenLeagueError)) {
    return (
      <div className="container mx-auto py-8 max-w-6xl">
        <Skeleton className="h-12 w-64 mb-4" />
        <Skeleton className="h-6 w-96 mb-8" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <Skeleton className="h-32 col-span-1" />
          <Skeleton className="h-32 col-span-1" />
          <Skeleton className="h-32 col-span-1" />
          <Skeleton className="h-32 col-span-1" />
        </div>
      </div>
    );
  }

  if (!league || (error && isHiddenLeagueError)) {
    return (
      <div className="container mx-auto py-16 max-w-3xl text-center">
        <div className="mx-auto w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center mb-4">
          <AlertCircle className="h-8 w-8 text-destructive" />
        </div>
        <h2 className="text-2xl font-bold mb-2">League not found</h2>
        <p className="text-muted-foreground">The league you are looking for doesn't exist or you don't have access to it.</p>
      </div>
    );
  }

  const isSleeperLeague = league.provider === "sleeper";
  const displayedSync = syncResponse?.sync ?? league.sync;
  const lastAttempt = displayedSync?.lastAttempt ?? syncResponse?.run ?? null;
  const lastSuccessfulSyncAt = displayedSync?.lastSuccessfulSyncAt ?? null;
  const isFailed = !syncLeague.isPending && lastAttempt?.status === "FAILED";
  const isPartial = !syncLeague.isPending && lastAttempt?.status === "PARTIAL";
  const isStale = !isFailed && !isPartial && !syncLeague.isPending && Boolean(displayedSync?.isStale);
  const updated = syncLeague.isPending
    ? "Syncing…"
    : lastSuccessfulSyncAt
      ? `Updated ${formatDistanceToNow(new Date(lastSuccessfulSyncAt), { addSuffix: true })}`
      : isSleeperLeague ? "Not synced yet" : null;

  return (
    <div className="container mx-auto max-w-6xl px-4 py-8">
      <header className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <h1 className="truncate font-display text-3xl font-bold tracking-tight text-foreground md:text-4xl">
            {league.name}
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground" data-testid="league-meta">
            {[`${league.teamCount} teams`, league.settings.scoringFormat, league.season, updated].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LeagueSelector
            value={id}
            onValueChange={(leagueId) => setLocation(`/leagues/${leagueId}`)}
            className="w-full sm:w-56"
          />
          {isSleeperLeague && (
            <Button
              className="gap-2 rounded-full"
              onClick={handleSync}
              disabled={syncLeague.isPending}
              aria-busy={syncLeague.isPending}
            >
              {syncLeague.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              {syncLeague.isPending ? "Syncing…" : "Sync Now"}
            </Button>
          )}
        </div>
      </header>

      {(syncError || isFailed || error) && (
        <p role="alert" className="mb-6 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {syncError
            ?? (error
              ? `Couldn't refresh this league. Showing the last saved version. ${getApiErrorMessage(error, "")}`.trim()
              : `The last sync failed, so this may be out of date. ${lastAttempt?.error ?? ""}`.trim())}
        </p>
      )}

      {isPartial && !syncError && !error && (
        <p role="status" className="mb-6 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          The last sync only partly finished, so a few things may be missing. Try Sync Now.
        </p>
      )}

      <LeaguePlayers overview={overview!} hub={hubValues.hub} source={hubValues.source} onSourceChange={hubValues.setSource}>
      <Tabs
        value={activeTab}
        onValueChange={handleTabChange}
        className="w-full"
      >
        <TabsList className="mb-8 flex h-auto w-full justify-start gap-1 overflow-x-auto rounded-full bg-muted/40 p-1">
          {LEAGUE_TABS.map((tab) => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className="shrink-0 rounded-full px-4 py-2 text-sm font-medium text-muted-foreground transition-colors data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-sm"
            >
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="overview" className="mt-0 outline-none">
          <LeagueOverviewTab
            overview={overview}
            onChangeTeam={(teamId) => {
              setDraftSelectedTeamId(teamId);
              setIsTeamDialogOpen(true);
            }}
            onViewRoster={() => handleTabChange("rosters")}
            onViewLuck={() => handleTabChange("luck")}
          />
        </TabsContent>
        <TabsContent value="power-rankings" className="mt-0 outline-none">
          <LeaguePowerRankingsTab overview={overview} />
        </TabsContent>
        <TabsContent value="luck" className="mt-0 outline-none">
          <LeagueLuckTab overview={overview} />
        </TabsContent>
        <TabsContent value="matchups" className="mt-0 outline-none">
          <LeagueMatchupsTab overview={overview} />
        </TabsContent>
        <TabsContent value="rosters" className="mt-0 outline-none">
          <LeagueRostersTab overview={overview} />
        </TabsContent>
        <TabsContent value="trades" className="mt-0 outline-none">
          <LeagueTradesTab key={league.id} overview={overview} />
        </TabsContent>
        <TabsContent value="waivers" className="mt-0 outline-none">
          <LeagueWaiversTab key={league.id} overview={overview} />
        </TabsContent>
      </Tabs>
      </LeaguePlayers>
      <div className="mt-10">
        <ValuesCredit />
      </div>
      <Dialog
        open={isTeamDialogOpen}
        onOpenChange={(open) => {
          setIsTeamDialogOpen(open);
          if (open) setTeamError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Select Your Team</DialogTitle>
            <DialogDescription>
              We'll highlight your team across the league.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[300px] overflow-y-auto pr-2 py-4">
            {isLoadingTeams ? (
              <div className="flex flex-col items-center justify-center p-8 text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin mb-4" />
                <p>Loading teams...</p>
              </div>
            ) : teamsError ? (
              <div className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-center">
                <p className="text-sm text-destructive">
                  {getApiErrorMessage(teamsError, "We couldn't load the teams for this league.")}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => void refetchTeams()}
                >
                  Try again
                </Button>
              </div>
            ) : teamsData?.teams.length === 0 ? (
              <div className="text-center text-muted-foreground">
                <p>No teams found.</p>
              </div>
            ) : (
              <RadioGroup value={draftSelectedTeamId} onValueChange={setDraftSelectedTeamId} className="gap-2">
                <div>
                  <RadioGroupItem
                    value={NO_TEAM_SELECTION}
                    id="dialog-team-none"
                    className="peer sr-only"
                  />
                  <Label
                    htmlFor="dialog-team-none"
                    className="flex flex-col rounded-md border-2 border-muted bg-transparent p-3 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-primary/5 cursor-pointer"
                  >
                    <span className="font-semibold text-base">Choose later</span>
                  </Label>
                </div>
                {teamsData?.teams.map((t: LeagueTeam) => (
                  <div key={t.id}>
                    <RadioGroupItem value={t.id} id={`dialog-team-${t.id}`} className="peer sr-only" />
                    <Label
                      htmlFor={`dialog-team-${t.id}`}
                      className="flex flex-col rounded-md border-2 border-muted bg-transparent p-3 hover:bg-accent hover:text-accent-foreground peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-primary/5 cursor-pointer"
                    >
                      <span className="font-semibold text-base">{t.name}</span>
                      {t.managerName && <span className="text-xs text-muted-foreground">{t.managerName}</span>}
                    </Label>
                  </div>
                ))}
              </RadioGroup>
            )}
          </div>
          {teamError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              <p>{teamError}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={handleSelectTeam}
                disabled={selectTeam.isPending}
              >
                Try again
              </Button>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsTeamDialogOpen(false)} disabled={selectTeam.isPending}>Cancel</Button>
            <Button onClick={handleSelectTeam} disabled={!draftSelectedTeamId || selectTeam.isPending}>
              {selectTeam.isPending ? "Saving…" : "Save Selection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
