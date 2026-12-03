import { useMemo } from "react";
import { Link } from "wouter";
import { Users } from "lucide-react";
import { getListBetsQueryKey, useListBets, type Bet } from "@workspace/dih-api-client-react";
import { AwaitingLineTag, DemoTag, EmptyState, ErrorState, LeagueBadge, RowsSkeleton, selectionLine } from "@/components/bits";
import { BET_TYPE_LABEL, LEAGUES, errMsg, fmtDate, odds } from "@/lib/format";
import { usePrefs } from "@/components/prefs";

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const sideKey = (b: Bet) => [
  b.league, b.commence_time ?? `wk${b.week ?? ""}`, norm(b.event_name ?? ""), norm(b.market_key),
  norm(b.player_name), norm(b.selection), b.line_point ?? "", norm(b.side),
].join("|");

export default function Today() {
  const { timezone } = usePrefs();
  const params = { result: "pending" };
  const { data, isLoading, isError, error, refetch } = useListBets(params, {
    query: { queryKey: getListBetsQueryKey(params), refetchInterval: 30_000 },
  });

  const { groups, overlap } = useMemo(() => {
    const open = (data ?? []).filter((b) => !b.deleted_at && (b.result ?? "pending") === "pending");
    const overlap = new Map<string, Set<string>>();
    for (const b of open) {
      if (b.is_parlay || !b.commence_time || !b.event_name) continue;
      const k = sideKey(b);
      if (!overlap.has(k)) overlap.set(k, new Set());
      overlap.get(k)!.add(b.creator_name);
    }
    const byLeague = new Map<string, Bet[]>();
    for (const b of open) {
      const lg = b.is_parlay ? "Parlays" : b.league;
      if (!byLeague.has(lg)) byLeague.set(lg, []);
      byLeague.get(lg)!.push(b);
    }
    const order = [...LEAGUES, "Parlays"] as string[];
    const groups = [...byLeague.entries()]
      .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
      .map(([lg, list]) => [lg, list.sort((a, b) => (a.commence_time ?? a.posted_at).localeCompare(b.commence_time ?? b.posted_at))] as const);
    return { groups, overlap };
  }, [data]);

  const total = groups.reduce((s, [, l]) => s + l.length, 0);
  const shared = [...overlap.values()].filter((s) => s.size > 1).length;

  return (
    <div className="space-y-8">
      <section className="rise flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="num text-[11px] font-bold uppercase tracking-[0.25em] text-primary">On the board</div>
          <h1 className="display mt-2 text-4xl font-extrabold sm:text-5xl">Open picks</h1>
          <p className="mt-2 max-w-lg text-sm text-muted-foreground">Everything posted and not yet graded, grouped by league. When two or more creators are on the same side, it is flagged.</p>
        </div>
        <div className="flex gap-6 border-l-2 border-primary pl-4">
          <div>
            <div className="num text-3xl font-bold" data-testid="text-open-count">{isLoading ? "–" : total}</div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Open</div>
          </div>
          <div>
            <div className="num text-3xl font-bold text-primary" data-testid="text-overlap-count">{isLoading ? "–" : shared}</div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Shared sides</div>
          </div>
        </div>
      </section>

      {isLoading ? (
        <RowsSkeleton />
      ) : isError ? (
        <ErrorState title="Open picks unavailable" message={errMsg(error)} onRetry={() => refetch()} />
      ) : total === 0 ? (
        <EmptyState title="The board is clear" body="No open picks right now. New picks appear here as soon as they are recorded." />
      ) : (
        groups.map(([lg, list], gi) => (
          <section key={lg} className="rise space-y-2" style={{ animationDelay: `${gi * 50}ms` }}>
            <div className="flex items-center gap-3">
              <h2 className="display text-2xl font-extrabold">{lg}</h2>
              <span className="num text-xs text-muted-foreground">{list.length} open</span>
              <span className="h-px flex-1 bg-border" />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {list.map((b) => {
                const others = b.is_parlay ? [] : [...(overlap.get(sideKey(b)) ?? [])].filter((n) => n !== b.creator_name);
                return (
                  <Link key={b.id} href={`/bets/${b.id}`} data-testid={`card-open-${b.id}`} className="group rounded-md border bg-card p-4 transition-all hover:-translate-y-0.5 hover:border-primary/60">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {!b.is_parlay && <LeagueBadge league={b.league} />}
                        <span className="truncate uppercase tracking-wider">{BET_TYPE_LABEL[b.bet_type]}</span>
                        {b.is_demo && <DemoTag />}
                        {b.verified_odds == null && <AwaitingLineTag />}
                        {b.record_excluded && <span className="text-loss">Excluded from record</span>}
                      </div>
                      <span className="num shrink-0">{fmtDate(b.commence_time, timezone)}</span>
                    </div>
                    <div className="mt-2 flex items-end justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-bold group-hover:text-primary">{b.is_parlay ? "Multi-leg parlay" : selectionLine(b)}</div>
                        <div className="truncate text-xs text-muted-foreground">{b.is_parlay ? `led by ${b.event_name}` : b.event_name ?? `Week ${b.week ?? "?"} · game not matched`}</div>
                      </div>
                      <div className="num text-xl font-extrabold">{odds(b.verified_odds)}</div>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-dashed pt-2 text-xs">
                      <span className="font-semibold">{b.creator_name}</span>
                      {others.length > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-[3px] bg-primary/15 px-1.5 py-0.5 font-semibold text-primary" data-testid={`tag-overlap-${b.id}`}>
                          <Users className="h-3 w-3" /> Same side as {others.join(", ")}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">posted {fmtDate(b.posted_at, timezone)}</span>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
