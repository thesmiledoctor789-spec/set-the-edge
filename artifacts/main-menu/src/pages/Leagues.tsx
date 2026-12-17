import React, { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuth } from "@clerk/react";
import { getGetLeagueOverviewQueryKey, getLeagueOverview, getListLeaguesQueryKey, useListLeagues } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Plus, RefreshCw, Users, ShieldAlert } from "lucide-react";
import { userQueryKey } from "@/lib/query-keys";
import { LeagueLibraryCard } from "@/components/leagues/LeagueLibraryCard";

/** The list still works where no query client is mounted; it just skips the warm-up. */
function useOptionalQueryClient() {
  try { return useQueryClient(); } catch { return null; }
}

export function Leagues() {
  const { userId, isLoaded } = useAuth();
  const { data, isLoading, error, refetch, isFetching } = useListLeagues({
    query: {
      enabled: isLoaded && !!userId,
      queryKey: userQueryKey(userId, getListLeaguesQueryKey()),
      staleTime: 0,
      refetchOnMount: "always",
    },
  });
  const leagues = data?.leagues;
  const queryClient = useOptionalQueryClient();
  // Warm up the first few leagues so opening one is instant.
  useEffect(() => {
    if (!userId || !leagues) return;
    for (const league of leagues.slice(0, 4)) {
      void queryClient?.prefetchQuery?.({
        queryKey: userQueryKey(userId, getGetLeagueOverviewQueryKey(league.id)),
        queryFn: ({ signal }) => getLeagueOverview(league.id, { signal }),
        staleTime: 60_000,
      });
    }
  }, [queryClient, userId, leagues]);
  // The existing route boundary owns sign-in; never render cached private data
  // during an account transition, even if a disabled query retains a result.
  if (!isLoaded || !userId) return null;

  return (
    <div className="container mx-auto px-4 py-8 sm:py-10 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-7">
        <div>
          <h1 className="text-3xl font-display font-bold tracking-tight text-foreground">My Leagues</h1>
          <p className="text-sm text-muted-foreground mt-1.5">Your fantasy football leagues, in one place.</p>
        </div>
        <Button asChild><Link href="/leagues/add"><Plus aria-hidden="true" className="h-4 w-4" />Add League</Link></Button>
      </div>

      {isLoading && !error && (
        <div role="status" aria-label="Loading your leagues">
          <span className="sr-only">Loading your leagues…</span>
          <div aria-hidden="true" className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="rounded-xl border border-border/60 bg-card p-5 space-y-4">
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-9 w-full" />
            </div>
          ))}
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-5 flex items-start gap-3">
          <ShieldAlert aria-hidden="true" className="h-5 w-5 text-destructive flex-shrink-0" />
          <div>
            <h3 className="font-semibold text-destructive">Failed to load leagues</h3>
            <p className="text-sm text-muted-foreground mt-1">
              There was a problem loading your leagues. Please try again.
            </p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => void refetch()} disabled={isFetching} aria-busy={isFetching}>
              <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
              {isFetching ? "Retrying…" : "Try again"}
            </Button>
          </div>
        </div>
      )}

      {!isLoading && !error && leagues?.length === 0 && (
        <div className="text-center py-16 px-4 rounded-xl border border-dashed border-border bg-card/50">
          <div className="mx-auto w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-4">
            <Users className="h-8 w-8 text-primary" />
          </div>
          <h3 className="text-xl font-semibold mb-2">No leagues yet</h3>
          <p className="text-muted-foreground mb-6 max-w-md mx-auto">
              Add your Sleeper league or import one from your local Redraft library. Then choose your team and follow your season in League Hub.
          </p>
          <Button asChild size="lg"><Link href="/leagues/add"><Plus aria-hidden="true" className="h-4 w-4" />Import Your First League</Link></Button>
        </div>
      )}

      {!isLoading && !error && leagues && leagues.length > 0 && (
        <div>
          <p className="mb-3 text-xs font-medium text-muted-foreground">{leagues.length} {leagues.length === 1 ? "league" : "leagues"}</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {leagues.map((league) => <LeagueLibraryCard key={league.id} league={league} />)}
          </div>
        </div>
      )}
    </div>
  );
}
