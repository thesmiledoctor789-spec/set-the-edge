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
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertCircle, RefreshCw, Trophy, Settings, Users, Activity, BarChart, FileText, CheckCircle2, Loader2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { userQueryKey } from "@/lib/query-keys";
import { getApiErrorMessage } from "@/lib/api-errors";
import { LeagueOverviewTab } from "@/components/league/LeagueOverviewTab";
import { LeagueMatchupsTab } from "@/components/league/LeagueMatchupsTab";
import { LeagueRostersTab } from "@/components/league/LeagueRostersTab";
import { LeaguePowerRankingsTab } from "@/components/league/LeaguePowerRankingsTab";
import { LeagueTradesTab } from "@/components/league/LeagueTradesTab";
import { LeagueWaiversTab } from "@/components/league/LeagueWaiversTab";
import { LeagueSelector } from "@/components/leagues/LeagueSelector";

const NO_TEAM_SELECTION = "__none__";
const KNOWN_LEAGUE_TABS = new Set([
  "overview",
  "matchups",
  "rosters",
  "power-rankings",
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
    },
  });

  const league = overview?.league;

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
    await queryClient.invalidateQueries({
      queryKey: userQueryKey(requestIdentity.userId, getListLeaguesQueryKey()),
      exact: true,
    });
    if (!isCurrentRequest(requestIdentity)) return;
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
      queryKey: userQueryKey(requestIdentity.userId, getGetPowerRankingsQueryKey(requestIdentity.leagueId)),
      exact: true,
    });
    if (!isCurrentRequest(requestIdentity)) return;
    await queryClient.invalidateQueries({
      queryKey: userQueryKey(requestIdentity.userId, getListLeagueTeamsQueryKey(requestIdentity.leagueId)),
      exact: true,
    });
    if (!isCurrentRequest(requestIdentity)) return;
    await queryClient.invalidateQueries({
      queryKey: userQueryKey(requestIdentity.userId, getGetLeagueSettingsQueryKey(requestIdentity.leagueId)),
      exact: true,
    });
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
  const syncStatus = syncLeague.isPending
    ? "RUNNING"
    : lastAttempt?.status ?? "NOT_SYNCHRONIZED";
  const isPartial = lastAttempt?.status === "PARTIAL";
  const isFailed = lastAttempt?.status === "FAILED";
  const hasRefetchError = Boolean(error);
  const isStale = displayedSync?.isStale || isPartial || isFailed || hasRefetchError;

  return (
    <div className="container mx-auto py-8 max-w-6xl">
      <div className="mb-6 flex justify-end">
        <LeagueSelector
          value={id}
          onValueChange={(leagueId) => setLocation(`/leagues/${leagueId}`)}
          className="w-full max-w-xs"
        />
      </div>
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <Badge variant="outline" className="capitalize">{league.provider}</Badge>
            <Badge variant="secondary">{league.season}</Badge>
            <Badge variant={league.status === "SYNCED" ? "default" : "secondary"}>
              {league.status}
            </Badge>
          </div>
          <h1 className="text-3xl md:text-4xl font-display font-bold text-foreground">
            {league.name}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {league.teamCount} teams · {league.settings.scoringFormat}
          </p>
          {hasRefetchError && (
            <p
              role="alert"
              className="mt-3 rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning-foreground"
            >
              The latest league refresh failed. Showing cached details; data may be stale.
              {" "}{getApiErrorMessage(error, "Please try again shortly.")}
            </p>
          )}
          {isSleeperLeague ? (
            <div className="mt-3 space-y-2 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                <span className="inline-flex items-center gap-2">
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>
                    Last successful sync:{" "}
                    {lastSuccessfulSyncAt
                      ? formatDistanceToNow(new Date(lastSuccessfulSyncAt), { addSuffix: true })
                      : "Never"}
                  </span>
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="text-foreground">Sync status:</span>
                  <Badge
                    variant={
                      isFailed || isStale
                        ? "destructive"
                        : syncStatus === "SUCCESS"
                          ? "default"
                          : "secondary"
                    }
                    className="text-xs"
                  >
                    {syncStatus}
                  </Badge>
                </span>
                {lastAttempt && (
                  <span>
                    Latest attempt: {lastAttempt.status}
                  </span>
                )}
              </div>
              {isFailed && (
                <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive">
                  Latest sync failed. Existing league data is still available, but it is not current.
                  {lastAttempt?.error ? ` ${lastAttempt.error}` : ""}
                </p>
              )}
              {isPartial && (
                <p className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-warning">
                  Latest sync was partial. Displayed data may be incomplete and is not guaranteed fresh.
                  {Object.keys(lastAttempt?.counts ?? {}).length > 0 && (
                    <span className="block text-xs mt-1">
                      Resolution/processing counts:{" "}
                      {Object.entries(lastAttempt?.counts ?? {})
                        .map(([key, value]) => `${key} ${value}`)
                        .join(", ")}
                    </span>
                  )}
                </p>
              )}
              {!isFailed && !isPartial && displayedSync?.isStale && (
                <p className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-warning">
                  Data is stale{displayedSync.staleReason ? `: ${displayedSync.staleReason}` : "."}
                </p>
              )}
              {syncStatus === "SUCCESS" && !isStale && (
                <p className="text-xs text-muted-foreground">Data is current.</p>
              )}
              {syncError && (
                <p
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive"
                >
                  {syncError}
                </p>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 mt-3 text-sm text-muted-foreground">
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Not synchronized</span>
            </div>
          )}
        </div>
        {isSleeperLeague && (
          <Button
            variant="outline"
            className="gap-2"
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

      <Tabs
        value={activeTab}
        onValueChange={handleTabChange}
        className="w-full"
      >
        <TabsList className="mb-8 w-full justify-start overflow-x-auto border-b rounded-none p-0 h-auto bg-transparent">
          <TabsTrigger
            value="overview"
            className="data-[state=active]:bg-transparent data-[state=active]:border-primary border-b-2 border-transparent rounded-none px-4 py-3"
          >
            Overview
          </TabsTrigger>
          <TabsTrigger
            value="matchups"
            className="data-[state=active]:bg-transparent data-[state=active]:border-primary border-b-2 border-transparent rounded-none px-4 py-3"
          >
            Matchups
          </TabsTrigger>
          <TabsTrigger
            value="rosters"
            className="data-[state=active]:bg-transparent data-[state=active]:border-primary border-b-2 border-transparent rounded-none px-4 py-3"
          >
            Rosters
          </TabsTrigger>
          <TabsTrigger
            value="power-rankings"
            className="data-[state=active]:bg-transparent data-[state=active]:border-primary border-b-2 border-transparent rounded-none px-4 py-3"
          >
            Power Rankings
          </TabsTrigger>
          <TabsTrigger 
            value="trades" 
            className="data-[state=active]:bg-transparent data-[state=active]:border-primary border-b-2 border-transparent rounded-none px-4 py-3"
          >
            Trades
          </TabsTrigger>
          <TabsTrigger 
            value="waivers" 
            className="data-[state=active]:bg-transparent data-[state=active]:border-primary border-b-2 border-transparent rounded-none px-4 py-3"
          >
            Waivers
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-0 outline-none">
          <LeagueOverviewTab
            overview={overview}
            onChangeTeam={(teamId) => {
              setDraftSelectedTeamId(teamId);
              setIsTeamDialogOpen(true);
            }}
            onViewRoster={() => handleTabChange("rosters")}
          />
        </TabsContent>

        <TabsContent value="matchups" className="mt-0 outline-none">
          <LeagueMatchupsTab overview={overview} />
        </TabsContent>

        <TabsContent value="rosters" className="mt-0 outline-none">
          <Button variant="outline" size="sm" className="mb-4" onClick={() => handleTabChange("power-rankings")}>
            Refresh Stats Guy market values in Power Rankings
          </Button>
          <LeagueRostersTab overview={overview} />
        </TabsContent>

        <TabsContent value="power-rankings" className="mt-0 outline-none">
          <LeaguePowerRankingsTab overview={overview} />
        </TabsContent>
        <TabsContent value="trades" className="mt-0 outline-none">
          <LeagueTradesTab key={league.id} overview={overview} />
        </TabsContent>
        <TabsContent value="waivers" className="mt-0 outline-none">
          <LeagueWaiversTab key={league.id} overview={overview} />
        </TabsContent>
      </Tabs>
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
              Choose a team preference to highlight your rosters and matchups.
              This selection does not verify ownership.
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
                <p className="mt-2 text-xs">You can still save “Choose later” as your preference.</p>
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
                    <span className="text-xs text-muted-foreground">
                      Save this as a preference without selecting a team.
                    </span>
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
                      <span className="text-xs text-muted-foreground">Managed by {t.managerName || "Unknown"}</span>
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
              {selectTeam.isPending ? "Saving..." : "Save Selection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
