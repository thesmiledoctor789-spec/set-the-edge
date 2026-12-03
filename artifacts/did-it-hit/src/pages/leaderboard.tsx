import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Search } from "lucide-react";
import { getGetLeaderboardQueryKey, useGetLeaderboard, type CreatorRecord } from "@workspace/dih-api-client-react";
import { Switch } from "@/components/ui/switch";
import { CreatorAvatar } from "@/components/creator/identity";
import { DemoTag, EmptyState, ErrorState, PL, RowsSkeleton, Segmented, TrendLine } from "@/components/bits";
import { EMPTY_FILTERS, FilterBar, toParams, type Filters } from "@/components/filters";
import { cn } from "@/lib/utils";
import { errMsg, odds, pct, plClass } from "@/lib/format";

type SortKey = "profit" | "roi" | "bets" | "hit";

type Basis = "flat" | "sized";
const prof = (r: CreatorRecord, b: Basis) => (b === "sized" ? r.metrics.sized_profit ?? r.metrics.profit : r.metrics.profit);
const roiOf = (r: CreatorRecord, b: Basis) => (b === "sized" ? r.metrics.sized_roi ?? r.metrics.roi : r.metrics.roi);
const makeSorters = (b: Basis): Record<SortKey, (r: CreatorRecord) => number> => ({
  profit: (r) => (priced(r) ? prof(r, b) : -Infinity),
  roi: (r) => (priced(r) ? roiOf(r, b) : -Infinity),
  bets: (r) => r.metrics.bets,
  hit: (r) => r.metrics.hit_rate,
});

const priced = (r: CreatorRecord) => r.metrics.priced_settled > 0;
const PRICE_SORTS: SortKey[] = ["profit", "roi"];

export default function Leaderboard() {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [minOn, setMinOn] = useState(true);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("profit");
  const [basis, setBasis] = useState<Basis>("flat");

  const params = { ...toParams(filters), min_bets: minOn ? 10 : 0 } as Parameters<typeof useGetLeaderboard>[0];
  const { data, isLoading, isError, error, refetch, isFetching } = useGetLeaderboard(params, {
    query: { queryKey: getGetLeaderboardQueryKey(params) },
  });

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return [...(data ?? [])]
      .filter((r) => !needle || r.creator.name.toLowerCase().includes(needle) || (r.creator.handle ?? "").toLowerCase().includes(needle))
      .sort((a, b) => {
        const S = makeSorters(basis);
        const x = S[sort](a), y = S[sort](b);
        if (x === y) return 0;
        return y > x ? 1 : -1;
      });
  }, [data, q, sort, basis]);

  const totals = useMemo(() => {
    const all = data ?? [];
    return {
      creators: all.length,
      picks: all.reduce((s, r) => s + r.metrics.bets, 0),
      priced: all.reduce((s, r) => s + r.metrics.priced_settled, 0),
    };
  }, [data]);

  return (
    <div className="space-y-8">
      <section className="rise grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
        <div>
          <div className="num text-[11px] font-bold uppercase tracking-[0.25em] text-primary">Public ledger</div>
          <h1 className="display mt-2 text-4xl font-extrabold leading-[0.95] sm:text-6xl">
            Every pick, <span className="font-serif font-normal italic text-primary">one unit</span>,
            <br className="hidden sm:block" /> no exceptions.
          </h1>
          <p className="mt-3 max-w-xl text-sm text-muted-foreground">
            Records are graded at a flat 1 unit using only verified market prices. Manual prices are labeled unverified and never count toward units or ROI.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-5 border-l-2 border-primary pl-4 md:gap-8">
          <div>
            <div className="num text-2xl font-bold sm:text-3xl" data-testid="text-total-creators">{isLoading ? "–" : totals.creators}</div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Ranked</div>
          </div>
          <div>
            <div className="num text-2xl font-bold sm:text-3xl" data-testid="text-total-picks">{isLoading ? "–" : totals.picks}</div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Picks</div>
          </div>
          <div>
            <div className="num text-2xl font-bold text-primary sm:text-3xl" data-testid="text-total-priced">{isLoading ? "–" : totals.priced}</div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Verified graded</div>
          </div>
        </div>
      </section>

      <section className="rise space-y-3" style={{ animationDelay: "60ms" }}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <FilterBar value={filters} onChange={setFilters} />
          <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Switch checked={minOn} onCheckedChange={setMinOn} data-testid="switch-min-bets" />
            Minimum 10 picks
          </label>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Find a creator"
              data-testid="input-search"
              className="h-8 w-full rounded-[4px] border bg-card pl-8 pr-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary"
            />
          </div>
          <div className="flex items-center gap-2 overflow-x-auto">
            <Segmented
              testId="toggle-basis"
              value={basis}
              onChange={setBasis}
              options={[
                { value: "flat", label: "Flat 1u" },
                { value: "sized", label: "As sized" },
              ]}
            />
            <Segmented
              testId="sort"
              value={sort}
              onChange={setSort}
              options={[
                { value: "profit", label: "Units" },
                { value: "roi", label: "ROI" },
                { value: "hit", label: "Hit" },
                { value: "bets", label: "Volume" },
              ]}
            />
          </div>
        </div>
      </section>

      <section className="rise" style={{ animationDelay: "120ms" }}>
        {isLoading ? (
          <RowsSkeleton rows={5} />
        ) : isError ? (
          <ErrorState title="Leaderboard unavailable" message={errMsg(error)} onRetry={() => refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={q ? "No creator matches that search" : "Nobody qualifies yet"}
            body={minOn ? "The 10-pick minimum hides small samples. Turn it off to see everyone with at least one graded pick." : "Try widening the filters."}
            action={
              minOn ? (
                <button onClick={() => setMinOn(false)} className="text-sm font-semibold text-primary hover:underline" data-testid="button-disable-min">
                  Show all creators
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className={cn("overflow-hidden rounded-md border bg-card transition-opacity", isFetching && "opacity-80")}>
            <div className="hidden grid-cols-[2.5rem_minmax(0,1.6fr)_6rem_7rem_5rem_5rem_minmax(0,1.4fr)] gap-3 border-b bg-muted/40 px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground lg:grid">
              <span>#</span>
              <span>Creator</span>
              <span>Record</span>
              <span className="text-right">{basis === "flat" ? "Units (1u)" : "Units (sized)"}</span>
              <span className="text-right">ROI</span>
              <span className="text-right">Hit</span>
              <span>Trend</span>
            </div>
            {rows.map((r, i) => (
              <LeaderRow key={r.creator.id} r={r} basis={basis} rank={PRICE_SORTS.includes(sort) && !priced(r) ? null : i + 1} />
            ))}
          </div>
        )}
        <p className="mt-3 text-[11px] text-muted-foreground">
          Trend: cumulative flat 1u on verified market prices. Avg price shown is the mean verified American price.
        </p>
      </section>
    </div>
  );
}

function LeaderRow({ r, rank, basis }: { r: CreatorRecord; rank: number | null; basis: Basis }) {
  const m = { ...r.metrics, profit: prof(r, basis), roi: roiOf(r, basis) };
  const sizedNote = r.metrics.sized_profit != null && Math.abs(r.metrics.sized_profit - r.metrics.profit) > 0.005;
  const hasPrice = m.priced_settled > 0;
  const rk = rank == null ? "\u2014" : String(rank).padStart(2, "0");
  return (
    <Link
      href={`/creators/${r.creator.slug}`}
      data-testid={`row-creator-${r.creator.slug}`}
      className="row-hover group block border-b px-4 py-4 last:border-b-0 lg:grid lg:grid-cols-[2.5rem_minmax(0,1.6fr)_6rem_7rem_5rem_5rem_minmax(0,1.4fr)] lg:items-center lg:gap-3"
    >
      <div className="num hidden text-lg font-bold text-muted-foreground lg:block">{rk}</div>
      <div className="flex min-w-0 items-center gap-3">
        <span className="num w-6 text-sm font-bold text-muted-foreground lg:hidden">{rank ?? "\u2014"}</span>
        <CreatorAvatar creator={r.creator} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-bold group-hover:text-primary">{r.creator.name}</span>
            {r.creator.is_demo && <DemoTag />}
          </div>
          <div className="num truncate text-xs text-muted-foreground">
            {r.creator.handle ? `@${r.creator.handle.replace(/^@/, "")}` : r.creator.slug} · avg {m.priced_bets ? odds(m.avg_odds) : "\u2014"}
          </div>
        </div>
        <div className="text-right lg:hidden">
          {hasPrice ? (
            <>
              <div className={cn("num text-2xl font-extrabold leading-none", plClass(m.profit))}>{m.profit >= 0 ? "+" : "\u2212"}{Math.abs(m.profit).toFixed(2)}u</div>
              <div className={cn("num text-xs", plClass(m.roi))}>{pct(m.roi, 1, true)} ROI · {m.priced_settled} priced</div>
            </>
          ) : (
            <UnpricedNote m={m} />
          )}
        </div>
      </div>
      <div className="num mt-3 flex items-center justify-between text-xs text-muted-foreground lg:mt-0 lg:block lg:text-sm lg:text-foreground">
        <span>
          {m.wins}-{m.losses}-{m.pushes}
          {m.pending > 0 && <span className="ml-1 text-primary lg:block lg:ml-0 lg:text-[10px]">{m.pending} open</span>}
        </span>
        <span className="lg:hidden">{pct(m.hit_rate)} hit · {m.bets} picks</span>
      </div>
      <div className="hidden text-right lg:block">
        {hasPrice ? <><PL value={m.profit} className="text-xl font-extrabold" />{sizedNote && basis === "flat" && <div className="num text-[10px] text-muted-foreground" data-testid={`text-sized-${r.creator.slug}`}>{(r.metrics.sized_profit ?? 0) >= 0 ? "+" : "\u2212"}{Math.abs(r.metrics.sized_profit ?? 0).toFixed(2)}u sized</div>}</> : <UnpricedNote m={m} />}
      </div>
      <div className={cn("num hidden text-right text-sm lg:block", hasPrice ? plClass(m.roi) : "text-muted-foreground")}>{hasPrice ? pct(m.roi, 1, true) : "n/a"}</div>
      <div className="num hidden text-right text-sm lg:block">{pct(m.hit_rate)}</div>
      <div className="mt-3 lg:mt-0">
        {hasPrice ? <TrendLine points={r.trend} height={36} /> : <div className="num text-[10px] uppercase tracking-widest text-muted-foreground">No priced trend</div>}
      </div>
    </Link>
  );
}

function UnpricedNote({ m }: { m: CreatorRecord["metrics"] }) {
  return (
    <div className="text-right" data-testid="text-units-unavailable">
      <div className="num text-sm font-bold text-muted-foreground">Units n/a</div>
      <div className="num text-[10px] uppercase tracking-widest text-primary">{m.awaiting_lines > 0 ? `${m.awaiting_lines} awaiting lines` : "no priced picks"}</div>
    </div>
  );
}
