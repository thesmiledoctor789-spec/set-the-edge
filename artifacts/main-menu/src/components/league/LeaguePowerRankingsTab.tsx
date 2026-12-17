import {
  useGetPowerRankings,
  getGetPowerRankingsQueryKey,
  type LeagueOverview,
  type PowerRankingTeam,
} from "@workspace/api-client-react";
import { Fragment, useState } from "react";
import { useAuth } from "@clerk/react";
import { RankOverTime, TeamComparison, TeamRosterBreakdown, TeamValueTable } from "./TeamInsights";
import { useLeagueSource } from "./LeaguePlayers";
import { ValuesSource } from "@/components/trade/ValuesSource";
import { BarChart3 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { userQueryKey } from "@/lib/query-keys";
import { EmptyState, Panel, PremiumAside, TabHeader, YouBadge, selectedTeamIdOf } from "./LeagueUi";

const pct = (weight: number) => `${Math.round(weight * 100)}%`;

function record(team: PowerRankingTeam) {
  const { wins, losses, ties } = team.record ?? {};
  if (wins == null || losses == null) return "-";
  return `${wins}-${losses}${ties ? `-${ties}` : ""}`;
}

function Meter({ value }: { value: number | null | undefined }) {
  if (value == null || !Number.isFinite(value)) return <span className="text-muted-foreground">-</span>;
  return (
    <span className="flex items-center justify-end gap-2">
      <span aria-hidden="true" className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-muted/50 sm:block">
        <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(4, Math.min(100, value))}%` }} />
      </span>
      <span className="w-8 text-right tabular-nums text-foreground">{Math.round(value)}</span>
    </span>
  );
}

export function LeaguePowerRankingsTab({ overview }: { overview: LeagueOverview }) {
  const [open, setOpen] = useState<string | null>(null);
  const { source, setSource } = useLeagueSource();
  const leagueId = overview?.league?.id ?? "";
  const { userId, isLoaded } = useAuth();
  const { data, isLoading, error, refetch } = useGetPowerRankings(leagueId, {
    query: {
      enabled: isLoaded && !!userId && !!leagueId,
      queryKey: userQueryKey(userId, getGetPowerRankingsQueryKey(leagueId)),
      staleTime: 60_000,
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-3" role="status" aria-label="Loading Power Rankings">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-80 w-full rounded-2xl" />
      </div>
    );
  }

  if (!data || data.rankings.length === 0) {
    return (
      <EmptyState icon={<BarChart3 className="h-5 w-5" />} title={error ? "Couldn't load Power Rankings" : "No rankings yet"}>
        {error ? "Something went wrong on our end." : "Sync the league and they'll show up here."}
        {error && <Button variant="outline" size="sm" className="mx-auto mt-4 block" onClick={() => void refetch()}>Try again</Button>}
      </EmptyState>
    );
  }

  const ranked = data.status === "READY";
  const weights = data.configuration.weights;
  const selectedTeamId = selectedTeamIdOf(overview);
  const managers = new Map(overview.teams.map(team => [team.id, team.managerName]));
  const rows = [...data.rankings].sort((a, b) =>
    (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER));

  return (
    <div className="space-y-6" data-testid="power-rankings">
      <TabHeader
        title="Power Rankings"
      />

      {!ranked && (
        <p role="status" className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
          Rankings aren't ready yet - we're still missing some data for this league. Try syncing again in a bit.
        </p>
      )}

      <Panel className="overflow-hidden">
        <div className="overflow-x-auto">
          <table aria-label="Power Rankings" className="w-full whitespace-nowrap text-sm">
            <thead>
              <tr className="border-b border-border/60 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="w-14 px-4 py-3 text-center">#</th>
                <th className="px-3 py-3">Team</th>
                <th className="px-3 py-3 text-right">Record</th>
                <th className="px-3 py-3 text-right" title="How strong the best starting lineup is, 0–100">Starter strength</th>
                <th className="px-3 py-3 text-right">PF</th>
                <th className="px-4 py-3 text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {rows.map(team => {
                const mine = team.teamId === selectedTeamId;
                const top = ranked && team.rank != null && team.rank <= 3;
                return (
                  <Fragment key={team.teamId}>
                  <tr data-testid={`row-team-${team.teamId}`} className={`cursor-pointer ${mine ? "bg-primary/[0.06]" : "hover:bg-muted/20"}`} onClick={() => setOpen(open === team.teamId ? null : team.teamId)}>
                    <td className="px-4 py-3 text-center">
                      <span className={`inline-flex h-8 w-8 items-center justify-center rounded-full font-display text-base font-bold tabular-nums ${top ? "bg-primary/15 text-primary" : "text-muted-foreground"}`}>
                        {ranked && team.rank != null ? team.rank : "-"}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <span className="flex items-center gap-2 font-semibold text-foreground">
                        <button type="button" aria-expanded={open === team.teamId} aria-label={`Show ${team.teamName} roster`} className="max-w-[11rem] truncate text-left sm:max-w-[16rem]">{team.teamName}</button>
                        {mine && <YouBadge />}
                      </span>
                      {managers.get(team.teamId) && <span className="block text-xs text-muted-foreground">{managers.get(team.teamId)}</span>}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-foreground">{record(team)}</td>
                    <td className="px-3 py-3"><Meter value={team.startingRosterValueScore} /></td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{team.pointsFor == null ? "-" : team.pointsFor.toFixed(1)}</td>
                    <td className="px-4 py-3 text-right font-display text-base font-bold tabular-nums text-foreground">
                      {ranked && team.powerScore != null ? team.powerScore.toFixed(1) : "-"}
                    </td>
                  </tr>
                  {open === team.teamId && <tr><td colSpan={6} className="whitespace-normal bg-muted/20 px-4 py-4"><TeamRosterBreakdown overview={overview} teamId={team.teamId} /></td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-xl font-bold text-foreground">Rosters and values</h3>
        <ValuesSource value={source} onChange={setSource} />
      </div>
      <TeamValueTable overview={overview} />
      <RankOverTime overview={overview} mode="power" />
      <TeamComparison overview={overview} />
      <PremiumAside testId="power-rankings-premium-entry" title="Advanced Power Rankings - Coming Soon"
        description="History and deeper league analytics are planned for Premium. These rankings stay free." />
    </div>
  );
}
