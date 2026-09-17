import { Link } from "wouter";
import { ArrowRight, CheckCircle2, Clock3, RefreshCw, TriangleAlert, UserRound, LayoutDashboard } from "lucide-react";
import type { LeagueListItem } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

function syncPresentation(league: LeagueListItem) {
  if (league.provider === "local") {
    return { label: "Imported league", Icon: CheckCircle2, color: "text-muted-foreground" };
  }
  const sync = league.sync;
  if (!sync) return { label: "Sync status unavailable", Icon: TriangleAlert, color: "text-muted-foreground" };
  if (sync.lastAttempt?.status === "FAILED") {
    return { label: "Sync failed", Icon: TriangleAlert, color: "text-destructive" };
  }
  if (sync.lastAttempt?.status === "RUNNING") {
    return { label: "Sync in progress", Icon: RefreshCw, color: "text-warning" };
  }
  if (sync.lastAttempt?.status === "PARTIAL") {
    return { label: "Incomplete sync", Icon: TriangleAlert, color: "text-warning" };
  }
  if (!sync.lastSuccessfulSyncAt) {
    return { label: "Never synced", Icon: Clock3, color: "text-muted-foreground" };
  }
  if (sync.isStale) return { label: "Sync needed", Icon: Clock3, color: "text-warning" };
  return { label: "Up to date", Icon: CheckCircle2, color: "text-emerald-600 dark:text-emerald-400" };
}

export function LeagueLibraryCard({ league }: { league: LeagueListItem }) {
  const href = `/leagues/${league.id}`;
  const { label, Icon, color } = syncPresentation(league);
  const timestamp = league.provider === "local"
    ? league.lastSuccessfulImport
    : league.sync?.lastSuccessfulSyncAt;
  const date = timestamp ? new Date(timestamp) : null;
  const validDate = date && Number.isFinite(date.getTime()) ? date : null;

  return (
    <article aria-labelledby={`league-title-${league.id}`} className="min-w-0 flex flex-col rounded-xl border border-border/60 bg-card transition-colors hover:border-primary/40">
      <div className="p-5 pb-4 space-y-4 flex-1">
        <header>
          <h2 id={`league-title-${league.id}`} className="font-display text-xl font-bold leading-snug break-words">
            <Link href={href} className="rounded-sm hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              {league.name}
            </Link>
          </h2>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <span>{league.season}</span><span aria-hidden="true">·</span>
            <span>{league.provider === "sleeper" ? "Sleeper" : "Local import"}</span>
            <span aria-hidden="true">·</span><span>{league.teamCount} Teams</span>
          </p>
          {league.scoringFormat && <Badge variant="secondary" className="mt-2 font-normal">{league.scoringFormat}</Badge>}
        </header>

        <div className="flex items-start gap-3 rounded-lg border border-border/40 bg-muted/20 px-3 py-2.5">
          <UserRound aria-hidden="true" className="h-4 w-4 mt-0.5 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Your Team</p>
            {league.selectedTeam ? (
              <p className="mt-0.5 text-sm font-semibold break-words">{league.selectedTeam.name}</p>
            ) : (
              <Link href={href} title="Choose your team in League Hub" className="mt-0.5 inline-flex text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                Select your team
              </Link>
            )}
          </div>
        </div>

        <div className="space-y-1">
          <p className={`flex items-center gap-1.5 text-xs font-medium ${color}`}>
            <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{label}
          </p>
          <p className="text-xs text-muted-foreground">
            {validDate ? (
              <>{league.provider === "local" ? "Last imported" : "Last successful sync"}:{" "}
                <time dateTime={validDate.toISOString()}>{validDate.toLocaleString(undefined, {
                  month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
                })}</time>
              </>
            ) : league.provider === "local" ? "Import date unavailable"
              : league.sync ? "No successful sync recorded" : "Open League Hub to check sync details"}
          </p>
        </div>
      </div>
      <div className="border-t border-border/40 px-5 py-3 flex flex-wrap gap-2">
        <Button asChild className="flex-1 min-w-0">
          <Link href={href}>Open League<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
        </Button>
        <Button variant="outline" asChild className="flex-none px-3 text-muted-foreground hover:text-foreground">
          <Link href={`/?league=${encodeURIComponent(league.id)}`} title="View on Dashboard">
            <LayoutDashboard aria-hidden="true" className="h-4 w-4" />
            Dashboard
          </Link>
        </Button>
      </div>
    </article>
  );
}