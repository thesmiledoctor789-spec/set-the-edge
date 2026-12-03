import { useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "wouter";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { getGetCreatorQueryKey, useGetCreator, type Breakdown, type GetCreatorParams } from "@workspace/dih-api-client-react";
import { CreatorAvatar, SelfSubmittedBadge, SocialLinks, isLivePick } from "@/components/creator/identity";
import { StakingLab } from "@/components/creator/staking-lab";
import { Skeleton } from "@/components/ui/skeleton";
import { AwaitingLineTag, BetRow, DemoTag, EmptyState, ErrorState, PL, RowsSkeleton, Segmented, Stat, TrendLine } from "@/components/bits";
import { EMPTY_FILTERS, FilterBar, toParams, type Filters } from "@/components/filters";
import { cn } from "@/lib/utils";
import { BET_TYPE_LABEL, errMsg, fmtDate, odds, pct, plClass, units } from "@/lib/format";
import { usePrefs } from "@/components/prefs";
import { ShareButton } from "@/components/share-button";

type ResFilter = "all" | "pending" | "win" | "loss" | "push" | "void";
type Origin = "all" | "live" | "imported";

export default function CreatorPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const { timezone } = usePrefs();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [res, setRes] = useState<ResFilter>("all");
  const [tab, setTab] = useState<"league" | "type" | "monthly">("league");
  const [origin, setOrigin] = useState<Origin>("all");
  // `history` is accepted server-side; added to generated params on next codegen.
  const params = { ...toParams(filters), history: origin } as GetCreatorParams;
  const { data, isLoading, isError, error, refetch } = useGetCreator(slug, params, {
    query: { queryKey: getGetCreatorQueryKey(slug, params), enabled: !!slug, refetchInterval: 30_000 },
  });

  const originBets = useMemo(() => data?.bets ?? [], [data]);
  const bets = useMemo(() => {
    const list = [...originBets].sort((a, b) => b.posted_at.localeCompare(a.posted_at));
    return res === "all" ? list : list.filter((b) => (b.result ?? "pending") === res);
  }, [originBets, res]);

  if (isLoading) {
    return (
      <div className="space-y-6" data-testid="state-loading">
        <div className="flex items-center gap-4">
          <Skeleton className="h-16 w-16 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-8 w-56" />
            <Skeleton className="h-4 w-32" />
          </div>
        </div>
        <Skeleton className="h-40 w-full" />
        <RowsSkeleton />
      </div>
    );
  }
  if (isError || !data) {
    const notFound = (error as { status?: number } | null)?.status === 404;
    return (
      <div className="space-y-4">
        <BackLink />
        <ErrorState title={notFound ? "No creator at this address" : "Could not load this creator"} message={errMsg(error)} onRetry={notFound ? undefined : () => refetch()} />
      </div>
    );
  }

  const { creator } = data;
  const m = data.metrics;
  const trend = data.trend;
  const hasLive = creator.verified_submitter || data.bets.some(isLivePick);
  const sizedProfit = m.sized_profit;
  const sizedRoi = m.sized_roi;
  const hasPrice = m.priced_settled > 0;
  const closingSamples = originBets.filter(b=>!b.record_excluded && b.line_status === "found" && b.clv_pct != null && Number.isFinite(b.clv_pct));
  const averageClv = closingSamples.length ? closingSamples.reduce((n,b)=>n+b.clv_pct!,0)/closingSamples.length : null;
  const autoCounts = originBets.reduce<Record<string, number>>((acc, b) => { if (b.automation_status && b.automation_status !== "manual") acc[b.automation_status] = (acc[b.automation_status] ?? 0) + 1; return acc; }, {});
  const breakdown: Breakdown[] = tab === "league" ? data.by_league : tab === "type" ? data.by_type : data.monthly;

  return (
    <div className="space-y-8">
      <BackLink />
      <section className="rise flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-center gap-4">
          <CreatorAvatar creator={creator} size="lg" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="display text-3xl font-extrabold sm:text-5xl" data-testid="text-creator-name">{creator.name}</h1>
              {creator.is_demo && <DemoTag />}
              {hasLive && <SelfSubmittedBadge />}
              {creator.active === false && <span className="num rounded-[3px] bg-muted px-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Inactive</span>}
            </div>
            <div className="num mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
              {creator.handle && <span>@{creator.handle.replace(/^@/, "")}</span>}
              <span>tracked since {fmtDate(creator.created_at, timezone, false)}</span>
              {creator.platform_url && (
                <a href={creator.platform_url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 hover:text-primary" data-testid="link-platform">
                  platform <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            {creator.bio && <p className="mt-2 max-w-xl text-sm text-muted-foreground">{creator.bio}</p>}
            <div className="mt-3"><SocialLinks creator={creator} /></div>
          </div>
        </div>
        <ShareButton path={`/api/dih/share/creators/${encodeURIComponent(creator.slug)}`} label="Share creator" className="self-start sm:self-auto" />
      </section>

      {m.awaiting_lines > 0 && (
        <section className="rise flex flex-col gap-3 rounded-md border-2 border-dashed border-primary/60 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="banner-awaiting-lines">
          <div className="flex items-start gap-3">
            <AwaitingLineTag className="mt-0.5 shrink-0" />
            <div className="text-sm">
              <div className="font-semibold"><span className="num" data-testid="text-awaiting-count">{m.awaiting_lines}</span> of {m.bets} picks are awaiting line verification.</div>
              <p className="text-muted-foreground">They do not yet have verified historical prices and contribute no units or ROI. Games may already be matched. Units and ROI below use only the {m.priced_settled} eligible graded pick{m.priced_settled === 1 ? "" : "s"} with a recorded price. <Link href="/methodology" className="text-primary underline-offset-2 hover:underline">How lookups work</Link></p>
            </div>
          </div>
        </section>
      )}

      <FilterBar value={filters} onChange={setFilters} />

      <div className="rise flex flex-wrap items-center justify-between gap-2">
        <Segmented
          testId="tab-origin"
          value={origin}
          onChange={setOrigin}
          options={[
            { value: "all", label: "Combined" },
            { value: "live", label: "Live-tracked record" },
            { value: "imported", label: "Imported history" },
          ]}
        />
        <span className="text-[11px] text-muted-foreground">
          {origin === "all" ? "Live and imported picks together. This is the official record." : origin === "live" ? "Entered live by the creator and stamped by the server." : "Backfilled from the creator's posted history. Not timestamped live."}
        </span>
      </div>

      <section className="rise grid gap-px overflow-hidden rounded-md border bg-border lg:grid-cols-[1.3fr_1fr]">
        <div className="bg-card p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Flat 1u · verified prices only</div>
              {hasPrice ? (
                <>
                  <div className={cn("num mt-1 text-5xl font-extrabold leading-none sm:text-6xl", plClass(m.profit))} data-testid="text-profit">
                    {units(m.profit)}
                  </div>
                  <div className={cn("num mt-1 text-sm", plClass(m.roi))}>{pct(m.roi, 1, true)} ROI on {m.staked.toFixed(0)}u risked · {m.priced_settled} priced graded</div>
                  {sizedProfit != null && hasLive && (
                    <div className="num mt-3 inline-flex items-baseline gap-2 rounded-[4px] border border-dashed px-2.5 py-1.5 text-sm" data-testid="text-sized-profit">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">As sized</span>
                      <span className={cn("font-bold", plClass(sizedProfit))}>{units(sizedProfit)}</span>
                      {sizedRoi != null && <span className={cn("text-xs", plClass(sizedRoi))}>{pct(sizedRoi, 1, true)} ROI</span>}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="num mt-1 text-3xl font-extrabold leading-none text-muted-foreground sm:text-4xl" data-testid="text-profit">Unavailable</div>
                  <div className="num mt-1 text-sm text-muted-foreground">No graded pick has a verified price yet, so units and ROI are not computed.</div>
                </>
              )}
            </div>
            <div className="text-right">
              <div className="num text-2xl font-bold" data-testid="text-record">
                {m.wins}-{m.losses}-{m.pushes}
              </div>
              <div className="text-[10px] uppercase tracking-widest text-muted-foreground">W-L-P · {m.settled} graded</div>
            </div>
          </div>
          {hasPrice ? <TrendLine points={trend} height={90} className="mt-6" /> : <div className="ledger-grid mt-6 grid h-[90px] place-items-center rounded-[5px] border border-dashed text-[11px] uppercase tracking-widest text-muted-foreground">Trend appears once priced picks are graded</div>}
          <div className="mt-2 flex gap-4 text-[10px] uppercase tracking-widest text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className={cn("h-0.5 w-4", m.profit >= 0 ? "bg-win" : "bg-loss")} /> Cumulative flat 1u · verified prices</span>
          </div>
          <div className="mt-5 grid grid-cols-3 gap-4 border-t pt-4 sm:grid-cols-6">
            <Stat label="Picks" value={m.bets} />
            <Stat label="Hit rate" value={pct(m.hit_rate)} />
            <Stat label="Avg price" value={m.priced_bets ? odds(m.avg_odds) : "\u2014"} />
            <Stat label="Open" value={m.pending} />
            <Stat label="Awaiting line" value={m.awaiting_lines} />
            <Stat label="Void" value={m.voids} />
          </div>
        </div>
        <div className="flex flex-col bg-card p-5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Sample &amp; evidence</div>
          <div className="mt-4 space-y-3 text-sm">
            <Row label="Priced sample" value={<span data-testid="text-priced-sample">{m.priced_settled} graded / {m.priced_bets} priced</span>} />
            <Row label="W-L sample" value={<span data-testid="text-wl-sample">{m.settled} graded / {m.bets} total</span>} />
            {Object.keys(autoCounts).length > 0 && <Row label="Automation" value={<span data-testid="text-automation-counts">{Object.entries(autoCounts).map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`).join(" · ")}</span>} />}
            <Row label="Average closing line value" value={averageClv == null ? <span className="text-muted-foreground">Not available</span> : <span>{pct(averageClv,2,true)} · {closingSamples.length} picks</span>} />
          </div>
          <p className="mt-auto pt-4 text-[11px] leading-snug text-muted-foreground">
            Units and ROI count only prices found in a recorded market snapshot. Manual prices are labeled unverified on each pick record and are not eligible for units.
          </p>
        </div>
      </section>

      <StakingLab metrics={m} bets={originBets} />

      <section className="rise space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="display text-xl font-bold">Breakdown</h2>
          <Segmented
            testId="tab-breakdown"
            value={tab}
            onChange={setTab}
            options={[
              { value: "league", label: "League" },
              { value: "type", label: "Type" },
              { value: "monthly", label: "Month" },
            ]}
          />
        </div>
        {breakdown.length === 0 ? (
          <EmptyState title="No graded picks in this view" />
        ) : (
          <div className="overflow-x-auto rounded-md border bg-card">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
                  <th className="px-4 py-2 text-left font-semibold">Split</th>
                  <th className="px-3 py-2 text-right font-semibold">Record</th>
                  <th className="px-3 py-2 text-right font-semibold">Units</th>
                  <th className="px-3 py-2 text-right font-semibold">ROI</th>
                  <th className="px-4 py-2 text-right font-semibold">Hit</th>
                </tr>
              </thead>
              <tbody>
                {breakdown.map((b) => (
                  <tr key={b.label} className="row-hover border-b last:border-b-0" data-testid={`row-breakdown-${b.label}`}>
                    <td className="px-4 py-2.5 font-semibold">{BET_TYPE_LABEL[b.label] ?? b.label}</td>
                    <td className="num px-3 py-2.5 text-right">{b.metrics.wins}-{b.metrics.losses}-{b.metrics.pushes}</td>
                    <td className="px-3 py-2.5 text-right">{b.metrics.priced_settled > 0 ? <PL value={b.metrics.profit} /> : <span className="num text-xs text-muted-foreground">n/a</span>}</td>
                    <td className={cn("num px-3 py-2.5 text-right", b.metrics.priced_settled > 0 ? plClass(b.metrics.roi) : "text-muted-foreground")}>{b.metrics.priced_settled > 0 ? pct(b.metrics.roi, 1, true) : "n/a"}</td>
                    <td className="num px-4 py-2.5 text-right">{pct(b.metrics.hit_rate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rise space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="display text-xl font-bold">
            Full history <span className="num text-sm font-normal text-muted-foreground">{bets.length}</span>
          </h2>
          <div className="overflow-x-auto">
            <Segmented
              testId="filter-result"
              value={res}
              onChange={setRes}
              options={[
                { value: "all", label: "All" },
                { value: "pending", label: "Open" },
                { value: "win", label: "W" },
                { value: "loss", label: "L" },
                { value: "push", label: "P" },
                { value: "void", label: "Void" },
              ]}
            />
          </div>
        </div>
        {bets.length === 0 ? (
          <EmptyState title="No picks here" body="Nothing matches this combination of filters." />
        ) : (
          <div className="overflow-hidden rounded-md border bg-card">
            {bets.map((b) => (
              <BetRow key={b.id} bet={b} showCreator={false} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="num font-semibold">{value}</span>
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-primary" data-testid="link-back">
      <ArrowLeft className="h-3.5 w-3.5" /> Leaderboard
    </Link>
  );
}
