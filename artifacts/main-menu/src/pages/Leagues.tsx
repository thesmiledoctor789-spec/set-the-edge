import React from "react";
import { Link } from "wouter";
import { useAuth } from "@clerk/react";
import { getListLeaguesQueryKey, useListLeagues } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { RefreshCw, Users, Settings2, ShieldAlert } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { userQueryKey } from "@/lib/query-keys";

export function Leagues() {
  const { userId, isLoaded } = useAuth();
  const { data, isLoading, error } = useListLeagues({
    query: {
      enabled: isLoaded && !!userId,
      queryKey: userQueryKey(userId, getListLeaguesQueryKey()),
    },
  });
  const leagues = data?.leagues;

  return (
    <div className="container mx-auto py-8 max-w-5xl">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-display font-bold tracking-tight text-foreground">My Leagues</h1>
          <p className="text-muted-foreground mt-1">Manage your fantasy leagues across all providers.</p>
        </div>
        <Link href="/leagues/add">
          <Button>Add League</Button>
        </Link>
      </div>

      {isLoading && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="animate-pulse">
              <CardHeader className="pb-2">
                <Skeleton className="h-6 w-3/4 mb-2" />
                <Skeleton className="h-4 w-1/4" />
              </CardHeader>
              <CardContent>
                <div className="space-y-2 mt-4">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-4 w-full" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-6 flex items-start gap-4">
          <ShieldAlert className="h-6 w-6 text-destructive flex-shrink-0" />
          <div>
            <h3 className="font-semibold text-destructive">Failed to load leagues</h3>
            <p className="text-sm text-muted-foreground mt-1">
              There was a problem loading your leagues. Please try again.
            </p>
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
            Import your leagues from Sleeper or your local Redraft library to start tracking your season.
          </p>
          <Link href="/leagues/add">
            <Button size="lg">Import Your First League</Button>
          </Link>
        </div>
      )}

      {!isLoading && !error && leagues && leagues.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {leagues.map((league) => (
            <Card key={league.id} className="flex flex-col border-border/50 hover:border-primary/50 transition-colors">
              <CardHeader className="pb-4">
                <div className="flex justify-between items-start mb-2">
                  <Badge variant="outline" className="capitalize text-xs font-medium">
                    {league.provider}
                  </Badge>
                  <Badge variant={league.syncStatus === "SYNCED" ? "default" : "secondary"} className="text-xs">
                    {league.syncStatus}
                  </Badge>
                </div>
                <CardTitle className="text-xl leading-tight line-clamp-2">{league.name}</CardTitle>
                <CardDescription>{league.season} Season</CardDescription>
              </CardHeader>
              <CardContent className="flex-1">
                <div className="space-y-3 text-sm">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Users className="h-4 w-4" />
                    <span>{league.teamCount} Teams</span>
                  </div>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Settings2 className="h-4 w-4" />
                    <span>{league.scoringFormat}</span>
                  </div>
                  {league.selectedTeam ? (
                    <div className="mt-4 p-3 bg-accent/30 rounded-md border border-border/50">
                      <p className="text-xs font-medium text-muted-foreground mb-1 uppercase tracking-wider">Your Team</p>
                      <p className="font-semibold">{league.selectedTeam.name}</p>
                    </div>
                  ) : (
                    <div className="mt-4 p-3 bg-muted rounded-md border border-border/50 text-muted-foreground italic text-sm">
                      No team linked
                    </div>
                  )}
                </div>
              </CardContent>
              <CardFooter className="pt-4 border-t border-border/50 bg-muted/20 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <RefreshCw className="h-3 w-3" />
                  <span>
                    {league.lastSuccessfulImport
                      ? formatDistanceToNow(new Date(league.lastSuccessfulImport), { addSuffix: true })
                      : "Never synced"}
                  </span>
                </div>
                <Link href={`/leagues/${league.id}`}>
                  <Button variant="secondary" size="sm">Open League</Button>
                </Link>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
