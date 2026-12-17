import { WaiverBoard } from "./WaiverBoard";
import { PlayerAvatar, PlayerName } from "./LeaguePlayers";
import { useEffect, useState } from "react";
import { FileText, Minus, Plus } from "lucide-react";
import type { LeagueOverview, LeagueTradeAsset, LeagueWaiverTransaction } from "@workspace/api-client-react";
import { money, playerValue } from "./LeaguePlayerValue";
import { EmptyState, Panel, PillSelect, PremiumAside, TabHeader, YouBadge, selectedTeamIdOf, shortDate } from "./LeagueUi";

function typeLabel(type: string | null | undefined) {
  switch ((type ?? "").toUpperCase()) {
    case "WAIVER": return "Waiver";
    case "FREE_AGENT": return "Free agent";
    case "ADD": return "Add";
    case "DROP": return "Drop";
    default: return "Move";
  }
}

function Move({ asset, added }: { asset: LeagueTradeAsset; added: boolean }) {
  const name = asset.kind === "DRAFT_PICK" ? `${asset.season ?? ""} Round ${asset.round ?? "?"} pick`.trim() : asset.displayName || "Unknown player";
  return (
    <li className="flex items-center gap-2 text-sm">
      <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${added ? "bg-emerald-500/15 text-emerald-500" : "bg-rose-500/15 text-rose-500"}`}>
        {added ? <Plus className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
      </span>
      <span className="sr-only">{added ? "Added" : "Dropped"}</span>
      {asset.kind !== "DRAFT_PICK" && <PlayerAvatar player={asset} size={26} />}
      <span className={`min-w-0 flex-1 truncate ${added ? "font-medium text-foreground" : "text-muted-foreground"}`}>
        {asset.kind === "DRAFT_PICK" ? name : <PlayerName player={asset} />}{asset.kind !== "DRAFT_PICK" && asset.position ? <span className="text-xs text-muted-foreground"> {asset.position}</span> : null}
      </span>
      {asset.kind !== "DRAFT_PICK" && <span className="shrink-0 tabular-nums text-muted-foreground">{money(playerValue(asset))}</span>}
    </li>
  );
}

function TransactionRow({ transaction, overview }: { transaction: LeagueWaiverTransaction; overview: LeagueOverview }) {
  const userTeamId = selectedTeamIdOf(overview);
  const status = transaction.status?.toUpperCase();
  const failed = status === "FAILED";
  const complete = status === "COMPLETE";
  const hasBid = transaction.waiverBid != null;
  return (
    <article data-testid={`transaction-${transaction.id}`} className={`px-5 py-4 ${failed ? "opacity-60" : ""}`}>
      {transaction.teams.map((team, index) => {
        const name = team.teamName || overview.teams.find(candidate => candidate.id === team.teamId)?.name || "Unknown team";
        return (
          <div key={`${team.providerTeamId}:${index}`} className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-6">
            <div className="sm:w-56 sm:shrink-0">
              <p className="flex items-center gap-2 font-semibold text-foreground">
                <span className="truncate">{name}</span>
                {team.teamId === userTeamId && <YouBadge />}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span>{typeLabel(transaction.type)}</span>
                {hasBid && <span className="font-semibold text-primary">${transaction.waiverBid} bid</span>}
                {failed && <span className="font-semibold text-rose-500">Failed</span>}
                {!failed && !complete && <span className="font-semibold text-warning">Pending</span>}
              </p>
            </div>
            <ul className="min-w-0 flex-1 space-y-1.5">
              {team.added.map((asset, assetIndex) => <Move key={`add-${assetIndex}`} asset={asset} added />)}
              {team.dropped.map((asset, assetIndex) => <Move key={`drop-${assetIndex}`} asset={asset} added={false} />)}
              {team.added.length === 0 && team.dropped.length === 0 && <li className="text-sm text-muted-foreground">No players moved</li>}
            </ul>
          </div>
        );
      })}
    </article>
  );
}

export function LeagueWaiversTab({ overview }: { overview: LeagueOverview }) {
  const [team, setTeam] = useState("ALL");
  const [week, setWeek] = useState("ALL");
  useEffect(() => { setTeam("ALL"); setWeek("ALL"); }, [overview.league.id]);

  const time = (value: string | null | undefined) => {
    const parsed = value ? new Date(value).getTime() : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const transactions = [...(overview.waiverHistory?.transactions ?? [])].sort((a, b) => time(b.occurredAt) - time(a.occurredAt));
  const weeks = [...new Set(transactions.map(item => item.week).filter((value): value is number => value != null))].sort((a, b) => b - a);
  const shown = transactions.filter(item =>
    (week === "ALL" || String(item.week) === week) &&
    (team === "ALL" || item.teams.some(side => side.teamId === team)));

  // Group by day so the feed reads like a timeline.
  const groups: Array<{ label: string; items: LeagueWaiverTransaction[] }> = [];
  for (const item of shown) {
    const label = [item.week != null ? `Week ${item.week}` : null, shortDate(item.occurredAt)].filter(Boolean).join(" · ") || "Undated";
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(item); else groups.push({ label, items: [item] });
  }

  return (
    <div className="space-y-6">
      <WaiverBoard overview={overview} />
      <TabHeader
        title="Waivers"
        subtitle={transactions.length === 1 ? "1 move this season" : `${transactions.length} moves this season`}
        actions={transactions.length > 0 ? <>
          <PillSelect label="Filter by team" testId="filter-team" value={team} onChange={setTeam}>
            <option value="ALL">All teams</option>
            {overview.teams.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
          </PillSelect>
          <PillSelect label="Filter by week" testId="filter-week" value={week} onChange={setWeek}>
            <option value="ALL">All weeks</option>
            {weeks.map(value => <option key={value} value={String(value)}>Week {value}</option>)}
          </PillSelect>
        </> : undefined}
      />
      {transactions.length === 0 ? (
        <EmptyState icon={<FileText className="h-5 w-5" />} title="No waiver moves yet">Adds and drops will show up here after the next sync.</EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState title="No moves match those filters" />
      ) : (
        <div className="space-y-5">
          {groups.map((group, index) => (
            <section key={`${group.label}:${index}`}>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{group.label}</h3>
              <Panel className="divide-y divide-border/40">
                {group.items.map(item => <TransactionRow key={item.id} transaction={item} overview={overview} />)}
              </Panel>
            </section>
          ))}
        </div>
      )}
      <PremiumAside testId="waivers-premium-entry" title="Advanced Waiver Analysis - Coming Soon"
        description="Deeper waiver analysis is planned for Premium. Everything on this page stays free." />
    </div>
  );
}
