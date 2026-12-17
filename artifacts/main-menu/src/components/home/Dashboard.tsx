import { Link } from "wouter";
import { useAuth } from "@clerk/react";
import {
  useListLeagues, useGetLeagueOverview, useGetPowerRankings,
  getListLeaguesQueryKey, getGetLeagueOverviewQueryKey, getGetPowerRankingsQueryKey,
} from "@workspace/api-client-react";
import { userQueryKey } from "@/lib/query-keys";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ArrowRight, RefreshCw } from "lucide-react";
import { LeagueLibraryCard } from "../leagues/LeagueLibraryCard";
import { DashboardSummary } from "./DashboardSummary";

function LoadError({ children, retry, fetching }: {
  children: React.ReactNode; retry: () => void; fetching: boolean;
}) {
  return <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-5">
    <p className="text-sm">{children}</p>
    <Button variant="outline" size="sm" className="mt-3" onClick={retry} disabled={fetching}>
      <RefreshCw aria-hidden="true" className="h-3.5 w-3.5 mr-2" />Try again
    </Button>
  </div>;
}

function SummarySkeleton() {
  return <div role="status" aria-label="Loading selected league" className="grid gap-4 md:grid-cols-3">
    {[0, 1, 2].map(i => <Skeleton key={i} className="h-48 rounded-xl" />)}
  </div>;
}

export function Dashboard({ explicitLeagueId }: { explicitLeagueId: string | null }) {
  const { userId, isLoaded } = useAuth();
  const authenticated = isLoaded && !!userId;
  const list = useListLeagues({
    query: {
      enabled: authenticated,
      queryKey: userQueryKey(userId, getListLeaguesQueryKey()),
      staleTime: 0,
      refetchOnMount: "always",
    },
  });
  // A URL is navigation input, not authorization. Do not use retained data after
  // a list error, or choose a default when the URL has no explicit selection.
  const leagues = authenticated && !list.error && !list.isLoading ? list.data?.leagues ?? [] : [];
  const activeLeague = explicitLeagueId ? leagues.find(league => league.id === explicitLeagueId) : undefined;
  const leagueId = activeLeague?.id ?? "";
  const overview = useGetLeagueOverview(leagueId, {
    query: {
      enabled: authenticated && !!activeLeague,
      queryKey: userQueryKey(userId, getGetLeagueOverviewQueryKey(leagueId)),
      staleTime: 30_000,
    },
  });
  const overviewAllowed = !!activeLeague && !overview.error && overview.data?.league.id === leagueId;
  const rankings = useGetPowerRankings(leagueId, {
    query: {
      enabled: authenticated && overviewAllowed,
      queryKey: userQueryKey(userId, getGetPowerRankingsQueryKey(leagueId)),
      staleTime: 30_000,
    },
  });
  const rankingAccessDenied = rankings.error && typeof rankings.error === "object" &&
    "status" in rankings.error && [401, 403].includes(Number(rankings.error.status));

  if (!authenticated) return null;
  if (list.error) return <LoadError retry={() => void list.refetch()} fetching={list.isFetching}>
    Unable to load your leagues. Please try again.
  </LoadError>;
  if (list.isLoading || !list.data) return <div role="status" aria-label="Loading your leagues" className="space-y-4">
    <Skeleton className="h-7 w-40" />
    <div className="grid gap-4 sm:grid-cols-2">{[0, 1].map(i => <Skeleton key={i} className="h-52 rounded-xl" />)}</div>
  </div>;
  if (!leagues.length) return <section className="rounded-xl border border-dashed p-8 text-center">
    <h2 className="font-display text-xl font-bold">No leagues yet</h2>
    <p className="mt-2 text-sm text-muted-foreground">Add a league to see your team, matchups, and recent activity.</p>
    <div className="mt-5 flex flex-wrap justify-center gap-3">
      <Button asChild><Link href="/leagues/add">Add League</Link></Button>
      <Button variant="outline" asChild><Link href="/leagues">View My Leagues</Link></Button>
    </div>
  </section>;

  return <div className="flex flex-col gap-7">
    <section aria-label="Selected league" className="order-1 lg:order-2 min-w-0">
      {activeLeague ? <>
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">Selected league</p>
            <h2 className="mt-1 font-display text-2xl font-bold break-words">{activeLeague.name}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {activeLeague.season} · {activeLeague.provider === "sleeper" ? "Sleeper" : "Local import"} · {activeLeague.teamCount} teams
            </p>
          </div>
          <Button asChild size="sm"><Link href={`/leagues/${leagueId}`}>Open League Hub<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link></Button>
        </header>
        {overview.error || rankingAccessDenied ? <LoadError
          retry={() => { void overview.refetch(); if (rankingAccessDenied) void rankings.refetch(); }}
          fetching={overview.isFetching || rankings.isFetching}>
          Unable to load this league. Access may have changed. Please try again.
        </LoadError> : overview.isLoading || !overviewAllowed ? <SummarySkeleton /> :
          <DashboardSummary
            overview={overview.data!}
            rankings={rankings.data}
            rankingsLoading={rankings.isLoading}
            rankingsError={rankings.error}
            retryRankings={() => void rankings.refetch()}
            rankingsFetching={rankings.isFetching}
          />}
      </> : <div className="rounded-xl border border-dashed p-6">
        <h2 className="font-display text-lg font-bold">{explicitLeagueId ? "League unavailable" : "No league selected"}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {explicitLeagueId ? "This league is not in your library. View your leagues to choose an accessible dashboard." :
            "Choose Dashboard on a league card to see its summary. Your choice stays in this URL only."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="outline" asChild><Link href="/leagues">View My Leagues</Link></Button>
          <Button variant="ghost" asChild><Link href="/leagues/add">Add League</Link></Button>
        </div>
      </div>}
    </section>
    <section aria-label="My Leagues" className="order-2 lg:order-1 min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold">My Leagues</h2>
        <Link href="/leagues" className="text-sm font-medium text-primary hover:underline">
          View My Leagues{leagues.length > 2 ? ` (${leagues.length})` : ""}
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {leagues.slice(0, 2).map(league => <div key={league.id} className="min-w-0">
          <LeagueLibraryCard league={league} />
        </div>)}
      </div>
    </section>
  </div>;
}