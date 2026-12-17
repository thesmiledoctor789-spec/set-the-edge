import type {
  LeagueOverview,
  LeagueOverviewMatchup,
  LeagueTrade,
  LeagueTradeAsset,
  LeagueWaiverTransaction,
  PowerRankingsResponse,
} from "@workspace/api-client-react";
import { Activity, ArrowLeftRight, ChevronRight, RefreshCw, Trophy } from "lucide-react";
import { Link } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export interface DashboardSummaryProps {
  overview: LeagueOverview;
  rankings?: PowerRankingsResponse;
  rankingsLoading: boolean;
  rankingsError: unknown;
  retryRankings: () => void;
  rankingsFetching: boolean;
}

const number = (value: number | null | undefined) =>
  value != null && Number.isFinite(value) ? value.toFixed(2) : "-";

const date = (value: string | null | undefined) => {
  if (!value) return "unavailable";
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleString() : "unavailable";
};

const asset = (item: LeagueTradeAsset) =>
  item.kind === "DRAFT_PICK"
    ? `${item.season || "Unknown season"} round ${item.round || "unknown"} pick`
    : item.displayName || `Unresolved player ${item.providerPlayerId || "unknown"}`;

const assets = (items: LeagueTradeAsset[]) => items.length
  ? `${items.slice(0, 2).map(asset).join(", ")}${items.length > 2 ? ` +${items.length - 2} more` : ""}`
  : "none recorded";

const newest = <T extends { occurredAt: string | null }>(items: T[]) =>
  [...items].sort((a, b) => {
    const aTime = a.occurredAt ? Date.parse(a.occurredAt) : 0;
    const bTime = b.occurredAt ? Date.parse(b.occurredAt) : 0;
    return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
  })[0];

function validPairing(matchup: LeagueOverviewMatchup, overview: LeagueOverview) {
  const known = new Set(overview.teams.map(team => team.id));
  const ids = matchup.participants.map(participant => participant.teamId);
  return ids.length === 2 && ids.every(id => id !== null && known.has(id)) && new Set(ids).size === 2;
}

function finalized(matchup: LeagueOverviewMatchup, overview: LeagueOverview) {
  if (!validPairing(matchup, overview)) return false;
  const effective = matchup.effectiveFinalization;
  return effective
    ? effective.sameSeason && effective.structurallyValid && effective.completionState === "COMPLETE"
    : matchup.completionState === "COMPLETE";
}

function ownOutcome(matchup: LeagueOverviewMatchup, overview: LeagueOverview, teamId: string) {
  if (!finalized(matchup, overview)) return null;
  const own = matchup.participants.find(participant => participant.teamId === teamId);
  const opponent = matchup.participants.find(participant => participant.teamId !== teamId);
  if (
    own?.score == null ||
    opponent?.score == null ||
    !Number.isFinite(own.score) ||
    !Number.isFinite(opponent.score)
  ) return null;
  return own.score === opponent.score ? "T" : own.score > opponent.score ? "W" : "L";
}

function MatchupRows({
  matchup,
  overview,
  teamId,
}: {
  matchup: LeagueOverviewMatchup;
  overview: LeagueOverview;
  teamId: string;
}) {
  const outcome = ownOutcome(matchup, overview, teamId);
  return (
    <div className="space-y-2">
      {matchup.participants.map((participant, index) => {
        const isOwn = participant.teamId === teamId;
        const rowOutcome = outcome && (isOwn ? outcome : outcome === "W" ? "L" : outcome === "L" ? "W" : "T");
        return (
          <div
            key={`${participant.teamId || participant.providerTeamId || "unknown"}:${index}`}
            className={`flex min-w-0 items-center justify-between gap-2 rounded border p-2 ${
              isOwn ? "border-primary/40 bg-primary/5" : "border-border/50"
            }`}
          >
            <span className="min-w-0 break-words text-sm font-medium">
              {overview.teams.find(team => team.id === participant.teamId)?.name ||
                participant.teamName ||
                "Unresolved team"}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {rowOutcome && <Badge variant={rowOutcome === "W" ? "default" : "outline"}>{rowOutcome}</Badge>}
              <span className="font-mono text-sm font-semibold tabular-nums">{number(participant.score)}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function TradeSummary({ trade, overview }: { trade: LeagueTrade; overview: LeagueOverview }) {
  const complete = trade.status?.toUpperCase() === "COMPLETE";
  return (
    <section className="min-w-0 border-l-2 border-primary pl-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold">Latest trade</p>
        <Badge variant="outline" className={complete ? "" : "border-warning text-warning"}>
          {complete ? "Complete" : `${trade.status || "Status unavailable"} · unconfirmed`}
        </Badge>
      </div>
      <p className="mb-1 text-[11px] text-muted-foreground">
        {trade.week != null ? `Week ${trade.week} · ` : ""}{date(trade.occurredAt)}
      </p>
      {trade.teams.slice(0, 2).map((team, index) => {
        const name = team.teamName || overview.teams.find(item => item.id === team.teamId)?.name ||
          `Team ${team.providerTeamId}`;
        return (
          <p key={`${team.providerTeamId}:${index}`} className="break-words text-xs">
            <strong>{name}</strong> - {complete ? "received" : "reported receiving"}:{" "}
            {assets(team.received)};{" "}
            {complete ? "sent" : "reported sending"}: {assets(team.sent)}
          </p>
        );
      })}
      {trade.teams.length > 2 && <p className="text-xs text-muted-foreground">+{trade.teams.length - 2} more teams - see Trades</p>}
    </section>
  );
}

function WaiverSummary({
  transaction,
  overview,
}: {
  transaction: LeagueWaiverTransaction;
  overview: LeagueOverview;
}) {
  const complete = transaction.status?.toUpperCase() === "COMPLETE";
  return (
    <section className="min-w-0 border-l-2 border-primary/60 pl-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold">Latest waiver activity</p>
        <Badge variant="outline" className={complete ? "" : "border-warning text-warning"}>
          {complete ? "Complete" : `${transaction.status || "Status unavailable"} · unconfirmed`}
        </Badge>
      </div>
      <p className="mb-1 text-[11px] text-muted-foreground">
        {transaction.type.replace(/_/g, " ")}
        {transaction.week != null ? ` · Week ${transaction.week}` : ""} · {date(transaction.occurredAt)}
      </p>
      {transaction.teams.slice(0, 2).map((team, index) => {
        const name = team.teamName || overview.teams.find(item => item.id === team.teamId)?.name ||
          `Team ${team.providerTeamId}`;
        return (
          <p key={`${team.providerTeamId}:${index}`} className="break-words text-xs">
            <strong>{name}</strong> - {complete ? "added" : "requested add"}:{" "}
            {assets(team.added)};{" "}
            {complete ? "dropped" : "requested drop"}: {assets(team.dropped)}
          </p>
        );
      })}
      {transaction.teams.length > 2 && <p className="text-xs text-muted-foreground">+{transaction.teams.length - 2} more teams - see Waivers</p>}
    </section>
  );
}

export function DashboardSummary({
  overview,
  rankings,
  rankingsLoading,
  rankingsError,
  retryRankings,
  rankingsFetching,
}: DashboardSummaryProps) {
  const { league } = overview;
  const teamId = league.access?.selectedTeamId || league.access?.selectedTeam?.id || null;
  const selectedTeam = (teamId && overview.teams.find(team => team.id === teamId)) ||
    league.access?.selectedTeam || null;
  const standing = teamId ? overview.standings.rows.find(row => row.teamId === teamId) : undefined;
  const ranking = teamId ? rankings?.rankings.find(row => row.teamId === teamId) : undefined;
  const rankingReady = rankings?.status === "READY" && ranking?.status === "READY" &&
    ranking.rank != null && Number.isFinite(ranking.rank) &&
    ranking.powerScore != null && Number.isFinite(ranking.powerScore);

  const ownMatchups = teamId
    ? overview.matchups.filter(matchup => matchup.participants.some(participant => participant.teamId === teamId))
    : [];
  const observed = overview.observedWeek == null
    ? undefined
    : ownMatchups.find(matchup => matchup.week === overview.observedWeek);
  const upcoming = overview.observedWeek == null
    ? undefined
    : [...ownMatchups].filter(matchup => matchup.week > overview.observedWeek!).sort((a, b) => a.week - b.week)[0];
  const recentPersisted = [...ownMatchups].sort((a, b) => b.week - a.week)[0];
  const featured = observed || upcoming || recentPersisted;
  const recentFinal = [...ownMatchups]
    .filter(matchup => matchup.id !== featured?.id && finalized(matchup, overview) &&
      matchup.participants.every(participant => participant.score != null && Number.isFinite(participant.score)))
    .sort((a, b) => b.week - a.week)[0];

  const tradeHistoryAvailable = overview.tradeHistory.availability === "AVAILABLE";
  const waiverHistoryAvailable = overview.waiverHistory.availability === "AVAILABLE";
  const ownTrades = teamId ? overview.tradeHistory.trades.filter(trade => trade.teams.some(team => team.teamId === teamId)) : [];
  const ownWaivers = teamId ? overview.waiverHistory.transactions.filter(item => item.teams.some(team => team.teamId === teamId)) : [];
  const trade = tradeHistoryAvailable ? newest(ownTrades.length ? ownTrades : overview.tradeHistory.trades) : undefined;
  const waiver = waiverHistoryAvailable ? newest(ownWaivers.length ? ownWaivers : overview.waiverHistory.transactions) : undefined;

  return (
    <div className="min-w-0 space-y-5">
      {league.sync?.isStale && (
        <div role="status" className="rounded-lg border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-warning">
          Stale league data - this summary shows the last accepted saved overview.
        </div>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="min-w-0">
          <CardHeader className="pb-2"><CardTitle role="heading" aria-level={3} className="flex items-center gap-2 text-sm uppercase tracking-wider text-muted-foreground"><Trophy className="h-4 w-4 text-primary" />Power Ranking</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="break-words font-semibold">{selectedTeam?.name || "No team selected"}</p>
            {standing ? (
              <div><p className="text-xs text-muted-foreground">Saved league record</p><p className="font-mono font-semibold">{standing.wins ?? "-"}-{standing.losses ?? "-"}-{standing.ties ?? "-"}</p></div>
            ) : <p className="text-sm text-muted-foreground">{teamId ? "Saved record unavailable." : "Select a team in League Hub."}</p>}
            {rankingsLoading && !rankings ? <Skeleton className="h-14 w-full" /> : rankingReady ? (
              <div className="flex flex-wrap items-end gap-x-6 gap-y-2"><div><p className="text-xs text-muted-foreground">Current ranking</p><p className="text-3xl font-bold">#{ranking!.rank}</p></div><div><p className="text-xs text-muted-foreground">Power Score</p><p className="font-mono text-xl font-semibold">{number(ranking!.powerScore)}</p></div></div>
            ) : <p className="text-sm text-muted-foreground">Power ranking unavailable - calculation is not READY with a valid rank and score.</p>}
            {rankingsFetching && rankings && <p role="status" className="text-xs text-muted-foreground">Refreshing rankings; retained response remains displayed.</p>}
            {!!rankingsError && <div role="alert" className="text-xs text-destructive">Could not refresh rankings. {rankings ? "Showing the retained response where usable." : "No ranking response is available."}<Button variant="outline" size="sm" onClick={retryRankings} disabled={rankingsFetching} className="mt-2 w-full"><RefreshCw className={`mr-2 h-3 w-3 ${rankingsFetching ? "animate-spin" : ""}`} />Retry rankings</Button></div>}
            <div className="border-t pt-2 text-[11px] text-muted-foreground">
              <p>Ranking response: {rankings?.status || "unavailable"} · input {rankings ? date(rankings.freshness.lastSuccessfulSyncAt) : "unavailable"}{rankings?.freshness.isStale ? " · stale" : ""}</p>
              <p>{league.provider === "local" ? `Last imported: ${date(league.lastSuccessfulImport)}` : `Overview sync: ${date(league.sync?.lastSuccessfulSyncAt)}${league.sync?.isStale ? " · stale" : ""}`}</p>
            </div>
          </CardContent>
          <CardFooter><Link className="text-xs font-medium text-primary hover:underline" href={`/leagues/${league.id}/power-rankings`}>View Power Rankings</Link></CardFooter>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="pb-2"><CardTitle role="heading" aria-level={3} className="flex items-center gap-2 text-sm uppercase tracking-wider text-muted-foreground"><Activity className="h-4 w-4 text-primary" />Current Matchup</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {featured && teamId ? <><p className="text-xs text-muted-foreground">Week {featured.week} · {featured === observed ? "current observed" : featured === upcoming ? "upcoming saved" : "most recent saved fallback"} · {finalized(featured, overview) ? "finalized by Set the Edge" : "result pending"}</p><MatchupRows matchup={featured} overview={overview} teamId={teamId} /></> : <p className="text-sm text-muted-foreground">{teamId ? "No persisted matchup available." : "Select a team to view its matchup."}</p>}
            <p className="text-[11px] text-muted-foreground">Scores are persisted matchup scores; missing scores remain unavailable.</p>
            {recentFinal && teamId && <div className="border-t pt-2 text-xs"><strong>Recent finalized:</strong> Week {recentFinal.week} · {ownOutcome(recentFinal, overview, teamId)} · {recentFinal.participants.map(participant => `${participant.teamName || "Unresolved team"} ${number(participant.score)}`).join(" - ")}</div>}
          </CardContent>
          <CardFooter><Link className="text-xs font-medium text-primary hover:underline" href={`/leagues/${league.id}/matchups`}>View Matchups</Link></CardFooter>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="pb-2"><CardTitle role="heading" aria-level={3} className="flex items-center gap-2 text-sm uppercase tracking-wider text-muted-foreground"><ArrowLeftRight className="h-4 w-4 text-primary" />Recent Activity</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {!tradeHistoryAvailable ? <p className="text-sm text-muted-foreground">Trade history unavailable.</p> : trade ? <TradeSummary trade={trade} overview={overview} /> : <p className="text-sm text-muted-foreground">No saved trades.</p>}
            <p className="text-[11px] text-muted-foreground">Trade history: {tradeHistoryAvailable ? "available" : "unavailable"} · captured {date(overview.tradeHistory.capturedAt)}</p>
            {!waiverHistoryAvailable ? <p className="text-sm text-muted-foreground">Waiver history unavailable.</p> : waiver ? <WaiverSummary transaction={waiver} overview={overview} /> : <p className="text-sm text-muted-foreground">No saved waiver activity.</p>}
            <p className="text-[11px] text-muted-foreground">Waiver history: {waiverHistoryAvailable ? "available" : "unavailable"} · captured {date(overview.waiverHistory.capturedAt)}</p>
            {league.sync?.lastAttempt?.status === "PARTIAL" && <p className="text-xs text-warning">Latest league sync was PARTIAL; activity history may be incomplete.</p>}
          </CardContent>
          <CardFooter className="flex flex-wrap gap-4">
            <Link className="text-xs font-medium text-primary hover:underline" href={`/leagues/${league.id}/trades`}>View Trades</Link>
            <Link className="text-xs font-medium text-primary hover:underline" href={`/leagues/${league.id}/waivers`}>View Waivers</Link>
          </CardFooter>
        </Card>
      </div>

      <CardFooter className="flex min-w-0 flex-wrap items-center gap-2 px-0">
        <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Quick access</span>
        {[
          ["Overview", ""], ["Power Rankings", "/power-rankings"], ["Luck", "/luck"], ["Matchups", "/matchups"],
          ["Rosters", "/rosters"], ["Trades", "/trades"], ["Waivers", "/waivers"],
        ].map(([label, path]) => <Button key={label} variant="outline" size="sm" className="h-8 max-w-full text-xs" asChild><Link href={`/leagues/${league.id}${path}`}>{label}<ChevronRight className="ml-1 h-3 w-3" /></Link></Button>)}
      </CardFooter>
    </div>
  );
}