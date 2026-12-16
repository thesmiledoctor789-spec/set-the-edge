import { useState, useRef, useEffect } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@clerk/react";
import { useListRankingSets, getListRankingSetsQueryKey, getGetRankingSetQueryKey, useGetBackgroundLeagueSync, getGetBackgroundLeagueSyncQueryKey, RankingSetResponse, type BackgroundSyncResponse } from "@workspace/api-client-react";
import { userQueryKey } from "@/lib/query-keys";
import { ListOrdered, Plus, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { RankingsBoard } from "./RankingsBoard";
import { RankingSetSelector } from "./RankingSetSelector";
import { CreateRankingDialog } from "./CreateRankingDialog";
import type { OrderStatus } from "./use-ranking-order";
import { PlayerHeadshotsQueryProvider } from "./PlayerHeadshotsQueryProvider";

export function RankingsWorkspace() {
  const queryClient = useQueryClient();
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const status = useRef<OrderStatus>({ dirty: false, pending: false });
  const [boardGeneration, setBoardGeneration] = useState(0);
  const [publicationSlot, setPublicationSlot] = useState<HTMLDivElement | null>(null);
  const canLeave = () => !(status.current.dirty || status.current.pending) ||
    window.confirm("Leave this ranking? Local unsaved changes will be discarded. A save already in progress may still finish.");
  const openCreate = () => {
    if (!canLeave()) return;
    status.current = { dirty: false, pending: false };
    setBoardGeneration(value => value + 1);
    setIsCreateOpen(true);
  };

  const { data, isLoading, error, refetch } = useListRankingSets({ query: { queryKey: getListRankingSetsQueryKey(), staleTime: 60_000 } });

  // Freshness: when the shared market snapshot changes the server appends newly
  // eligible players on read without reordering. Refresh on focus/interval, but
  // only while the working order is clean so unsaved edits are never clobbered.
  const activeIdRef = useRef<string | null>(null);
  const refreshRef = useRef<() => boolean>(() => false);
  refreshRef.current = () => {
    if (status.current.dirty || status.current.pending) return false;
    void queryClient.invalidateQueries({ queryKey: getListRankingSetsQueryKey() });
    if (activeIdRef.current) void queryClient.invalidateQueries({ queryKey: getGetRankingSetQueryKey(activeIdRef.current) });
    return true;
  };

  // Global market snapshot: the app shell (BackgroundLeagueSync) polls this
  // shared, user-scoped status. When its snapshot changes the server appends
  // newly eligible players on GET, so refetch saved sets once it is safe:
  // immediately if clean, otherwise as soon as save/edits settle.
  const { userId, isLoaded } = useAuth();
  const { data: syncStatus } = useGetBackgroundLeagueSync({
    query: { enabled: isLoaded && !!userId, queryKey: userQueryKey(userId, getGetBackgroundLeagueSyncQueryKey()) },
  });
  const market = syncStatus?.market as (BackgroundSyncResponse["market"] & { snapshotId?: string | null }) | undefined;
  const marketVersion = market?.snapshotId ?? market?.lastSuccessfulAt ?? null;
  const seenVersion = useRef<string | null>(null);
  const pendingMarketRefresh = useRef(false);
  useEffect(() => {
    if (!marketVersion) return;
    if (seenVersion.current === null) { seenVersion.current = marketVersion; return; }
    if (seenVersion.current === marketVersion) return;
    seenVersion.current = marketVersion;
    pendingMarketRefresh.current = !refreshRef.current();
  }, [marketVersion]);
  const handleStatus = (value: OrderStatus) => {
    status.current = value;
    if (pendingMarketRefresh.current && !value.dirty && !value.pending) pendingMarketRefresh.current = !refreshRef.current();
  };

  useEffect(() => {
    const refresh = () => { refreshRef.current(); };
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(refresh, 5 * 60_000);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", onVisible); clearInterval(timer); };
  }, [queryClient]);

  const handleCreateSuccess = (id: string, newSetResponse: RankingSetResponse) => {
    // Cache the full detail response so the board can render instantly without waiting for a refetch
    queryClient.setQueryData(getGetRankingSetQueryKey(id), newSetResponse);

    // Optimistically update the list cache before setting the selected ID
    // This prevents activeSetId from briefly falling back to the old first set
    const queryKey = getListRankingSetsQueryKey();
    queryClient.setQueryData(queryKey, (oldData: any) => {
      if (oldData?.sets) {
        return { ...oldData, sets: [newSetResponse.set, ...oldData.sets] };
      }
      return { sets: [newSetResponse.set] };
    });

    setSelectedSetId(id);
    setIsCreateOpen(false);

    // Explicitly refetch in the background, but the UI is unblocked
    refetch();
  };

  const sets = data?.sets || [];

  // activeSetId prioritizes the selected ID. If none is explicitly selected, fall back to the first set.
  // We no longer require the selectedSetId to exist in `sets` before honoring it,
  // preventing the UI from dropping the active selection if the list refetch fails.
  const activeSetId = selectedSetId || (sets.length > 0 ? sets[0].id : null);
  const activeSet = sets.find(s => s.id === activeSetId);
  activeIdRef.current = activeSetId;

  const isAuthError = (error as any)?.status === 401 || (error as any)?.status === 403;

  const modeLabel = activeSet?.mode === "DRAFT" ? "Draft" : activeSet?.mode === "REST_OF_SEASON" ? "Rest-of-Season" : "Weekly";
  const scoringLabel = activeSet?.scoringFormat === "HALF_PPR" ? "Half PPR" : activeSet?.scoringFormat === "PPR" ? "Full PPR" : "Standard";
  const activeTitle = activeSet ? `${activeSet.season} ${modeLabel} Rankings` : "Rankings";

  return (
    <section className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-14" aria-labelledby="rankings-title">
      <header className="mb-8 flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
        {activeSet ? (
          <div>
            <h1 id="rankings-title" className="font-display text-3xl font-bold sm:text-4xl">{activeTitle}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-muted-foreground bg-muted/50 px-2 py-0.5 rounded border border-border/50">{scoringLabel}</span>
              {activeSet.week && <span className="text-sm font-medium text-muted-foreground bg-muted/50 px-2 py-0.5 rounded border border-border/50">Week {activeSet.week}</span>}
            </div>
          </div>
        ) : (
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-primary">Player Rankings</p>
            <h1 id="rankings-title" className="font-display text-3xl font-bold sm:text-4xl">Rankings</h1>
            <p className="mt-3 max-w-2xl text-muted-foreground">
              Your dedicated player rankings workspace.
            </p>
          </div>
        )}
        <div className="flex w-full flex-col items-stretch gap-3 sm:w-auto sm:items-end">
        {activeSetId && <div ref={setPublicationSlot} className="w-full sm:w-auto" />}
        {sets.length > 0 && !error && (
          <div className="flex w-full items-center gap-2 sm:w-auto sm:justify-end">
            <RankingSetSelector
              sets={sets}
              activeSetId={activeSetId}
              onChange={id => {
                if (id === activeSetId || !canLeave()) return;
                status.current = { dirty: false, pending: false };
                setSelectedSetId(id);
              }}
            />
            <Button size="icon" variant="outline" onClick={openCreate} title="Create Ranking">
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        )}
        </div>
      </header>

      {error && !activeSetId ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>{isAuthError ? "Authentication Required" : "Error loading rankings"}</AlertTitle>
          <AlertDescription className="flex flex-col gap-2 mt-2">
            <p>{isAuthError ? "Your session has expired or you lack permission to view ranking sets." : "There was a problem loading your ranking sets. Please try again."}</p>
            <div>
              {isAuthError ? (
                <Button asChild variant="outline" size="sm">
                  <Link href="/sign-in?redirect_url=%2Frankings">Sign in to continue</Link>
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={() => refetch()}>
                  Retry
                </Button>
              )}
            </div>
          </AlertDescription>
        </Alert>
      ) : isLoading && !activeSetId ? (
        <div className="space-y-4">
          <Skeleton className="h-[600px] w-full rounded-xl" />
        </div>
      ) : sets.length === 0 && !activeSetId ? (
        <Card className="border-border/50 bg-card/50">
          <CardContent className="flex flex-col items-center px-6 py-16 text-center">
            <div className="mb-5 rounded-xl bg-primary/10 p-4 text-primary">
              <ListOrdered className="h-8 w-8" aria-hidden="true" />
            </div>
            <h2 className="font-display text-xl font-semibold">Your rankings workspace</h2>
            <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">
              You haven't created any rankings yet. Start by generating one from the Set the Edge baseline.
            </p>
            <Button className="mt-8" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" />
              Create your first ranking
            </Button>
          </CardContent>
        </Card>
      ) : activeSetId ? (
        <div className="flex flex-col gap-6">
          {error && (
            <Alert variant="destructive" className="bg-destructive/10">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Warning</AlertTitle>
              <AlertDescription>
                We had trouble refreshing your latest ranking sets list in the background, but your selected board is still active.
              </AlertDescription>
            </Alert>
          )}
          <PlayerHeadshotsQueryProvider>
            <RankingsBoard setId={activeSetId} key={`${activeSetId}:${boardGeneration}`} onStatus={handleStatus} publicationSlot={publicationSlot} />
          </PlayerHeadshotsQueryProvider>
        </div>
      ) : null}

      <CreateRankingDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        onSuccess={handleCreateSuccess}
      />
    </section>
  );
}
