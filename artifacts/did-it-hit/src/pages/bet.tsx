import { type ReactNode } from "react";
import { Link, useParams } from "wouter";
import { ArrowLeft, ExternalLink, History, Hourglass, Trash2 } from "lucide-react";
import { getGetBetQueryKey, useGetBet, type Bet } from "@workspace/dih-api-client-react";
import { Skeleton } from "@/components/ui/skeleton";
import { AwaitingLineTag, DemoTag, ErrorState, isAwaitingLine, LeagueBadge, PL, ResultTag, selectionLine } from "@/components/bits";
import { cn } from "@/lib/utils";
import { BET_TYPE_LABEL, errMsg, fmtDate, odds } from "@/lib/format";
import { usePrefs } from "@/components/prefs";
import { AutomationTag, MovementLine } from "@/components/automation";
import { ShareButton } from "@/components/share-button";

function Field({ label, children, mono = true }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-dashed py-2 text-sm last:border-b-0">
      <span className="shrink-0 text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{label}</span>
      <span className={cn("min-w-0 text-right font-medium", mono && "num")}>{children}</span>
    </div>
  );
}

function LegCard({ leg, index }: { leg: Bet; index: number }) {
  const { timezone } = usePrefs();
  return (
    <div className="rounded-[5px] border bg-background/50 p-3" data-testid={`card-leg-${leg.id}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="num text-[10px] font-bold text-muted-foreground">L{index + 1}</span>
          <LeagueBadge league={leg.league} />
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
            {BET_TYPE_LABEL[leg.bet_type]} · {leg.season} {leg.season_type === "postseason" ? "post" : "reg"}
          </span>
        </div>
        <ResultTag result={leg.result} />
      </div>
      <div className="mt-2 font-semibold">{selectionLine(leg)}</div>
      <div className="mt-0.5 flex flex-wrap justify-between gap-x-4 text-xs text-muted-foreground">
        <span>{leg.event_name ?? "Game not matched"}</span>
        <span className="num">
          {odds(leg.verified_odds)}
        </span>
      </div>
      <div className="num mt-1 text-[11px] text-muted-foreground">starts {leg.commence_time ? fmtDate(leg.commence_time, timezone) : "unknown"} · {leg.market_key}</div>
    </div>
  );
}

export default function BetPage() {
  const { id } = useParams<{ id: string }>();
  const betId = Number(id);
  const valid = Number.isInteger(betId) && betId > 0;
  const { timezone } = usePrefs();
  const { data, isLoading, isError, error, refetch } = useGetBet(betId, {
    query: { queryKey: getGetBetQueryKey(betId), enabled: valid },
  });

  if (!valid) return <ErrorState title="That is not a pick number" message={`"${id}" is not a valid pick ID.`} />;
  if (isLoading) {
    return (
      <div className="mx-auto max-w-2xl space-y-4" data-testid="state-loading">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-[480px] w-full rounded-md" />
      </div>
    );
  }
  if (isError || !data) {
    const nf = (error as { status?: number } | null)?.status === 404;
    return (
      <div className="mx-auto max-w-2xl">
        <ErrorState title={nf ? "Pick record not found" : "Could not load this pick record"} message={errMsg(error)} onRetry={nf ? undefined : () => refetch()} />
      </div>
    );
  }

  const { bet, legs, audit } = data;
  const awaiting = isAwaitingLine(bet);
  const started = bet.commence_time != null && new Date(bet.commence_time).getTime() <= Date.now();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex items-center justify-between">
        <Link href={`/creators/${bet.creator_slug}`} className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-primary" data-testid="link-creator">
          <ArrowLeft className="h-3.5 w-3.5" /> {bet.creator_name}
        </Link>
        <div className="flex items-center gap-2">
          {bet.week != null && <ShareButton path={`/api/dih/share/weeks/${encodeURIComponent(bet.league)}/${encodeURIComponent(bet.season)}/${bet.season_type}/${bet.week}`} label="Share week" />}
          <ShareButton path={`/api/dih/share/bets/${bet.id}`} label="Copy link" />
        </div>
      </div>

      {bet.deleted_at && (
        <div className="rise flex gap-3 rounded-md border border-loss/40 bg-loss/5 p-4 text-sm" data-testid="banner-deleted">
          <Trash2 className="mt-0.5 h-4 w-4 shrink-0 text-loss" />
          <div>
            <div className="font-semibold">Removed from the record on {fmtDate(bet.deleted_at, timezone)}</div>
            <p className="text-muted-foreground">The original pick record stays public. The reason is in the audit log below.</p>
          </div>
        </div>
      )}

      {awaiting && !bet.record_excluded && (
        <div className="rise flex gap-3 rounded-md border-2 border-dashed border-primary/60 bg-primary/5 p-4 text-sm" data-testid="banner-awaiting-line">
          <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <div>
            <div className="font-semibold">Awaiting line verification</div>
            <p className="text-muted-foreground">This imported pick does not yet have a verified historical price, so it contributes no units or ROI. Eligible hand grades can count toward win-loss; excluded picks remain visible but do not count.</p>
          </div>
        </div>
      )}
      {bet.record_excluded && (
        <div className="rise rounded-md border bg-muted/30 p-4 text-sm" data-testid="banner-no-bet">
          <div className="font-semibold">No bet — excluded from the record</div>
          <p className="text-muted-foreground">{bet.matching_flags?.find(f=>f.startsWith("admin excluded: "))?.replace("admin excluded: ","") ?? "This pick is excluded."} It counts toward neither wins/losses nor monetary results. The original hand grade is retained below for reference.</p>
        </div>
      )}

      <article className="rise overflow-hidden rounded-md border bg-card shadow-[0_20px_60px_-30px_hsl(var(--primary)/0.35)]" data-testid="card-receipt">
        <div className="relative bg-primary px-5 py-4 text-primary-foreground">
          <div className="flex items-center justify-between">
            <span className="num text-[11px] font-bold uppercase tracking-[0.25em]">Pick #{String(bet.id).padStart(5, "0")}</span>
            <span className="num text-[11px] font-bold uppercase tracking-[0.2em]">{bet.is_parlay ? `${legs.length}-leg parlay` : BET_TYPE_LABEL[bet.bet_type]}</span>
          </div>
        </div>
        <div className="perf bg-primary" />
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-1.5">
            {bet.is_parlay ? [...new Set(legs.map((l) => l.league))].map((l) => <LeagueBadge key={l} league={l} />) : <LeagueBadge league={bet.league} />}
            {bet.is_demo && <DemoTag />}
            {awaiting && <AwaitingLineTag />}
            <AutomationTag status={bet.automation_status} />
            {bet.record_excluded && <span className="text-sm font-bold text-loss">Excluded from record</span>}
            {bet.import_batch_id != null && <span className="num rounded-[3px] border px-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground" data-testid="tag-import-batch">CSV import #{bet.import_batch_id}</span>}
            <span className="num rounded-[3px] border border-dashed px-1.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground" title="Price and result were entered by an admin, not pulled from a feed.">
              {awaiting ? "Manual import" : "Manual entry"}
            </span>
          </div>
          <h1 className="display mt-3 text-2xl font-extrabold leading-tight sm:text-3xl" data-testid="text-selection">
            {bet.is_parlay ? `${legs.length}-leg parlay` : selectionLine(bet)}
          </h1>
          {!bet.is_parlay && <div className="mt-1 text-sm text-muted-foreground" data-testid="text-event">{bet.event_name ?? <span className="italic">Game not matched yet{bet.week != null ? ` · week ${bet.week}` : ""}</span>}</div>}

          <div className="mt-6 grid grid-cols-2 gap-4 rounded-[5px] border bg-background/60 p-4">
            <div>
              <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Result</div>
              <div className="mt-1.5"><ResultTag result={bet.record_excluded ? "no_bet" : bet.result} className="h-6 text-xs" /></div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Flat 1u P/L</div>
              {bet.profit === null ? (
                <div className="mt-1 text-sm font-semibold text-primary" data-testid="text-profit-unavailable">{bet.record_excluded ? "Excluded from record" : "Unavailable until priced"}</div>
              ) : (
                <PL value={bet.profit} className="mt-1 block text-3xl font-extrabold leading-none" />
              )}
            </div>
          </div>

          <div className="mt-5">
            <Field label="Creator">
              <Link href={`/creators/${bet.creator_slug}`} className="hover:text-primary">{bet.creator_name}</Link>
            </Field>
            <Field label="Posted">{fmtDate(bet.posted_at, timezone)}{bet.entry_origin ? <span className="text-muted-foreground"> · {/import/i.test(bet.entry_origin) ? "imported" : /live|creator/i.test(bet.entry_origin) ? "server timestamp, entered live" : bet.entry_origin.replace(/_/g, " ")}</span> : null}</Field>
            {bet.release_at && <Field label="Went public">{fmtDate(bet.release_at, timezone)}</Field>}
            {bet.odds_taken != null && <Field label="Price taken"><span data-testid="text-odds-taken">{odds(bet.odds_taken)}{bet.taken_book ? ` @ ${bet.taken_book}` : ""}</span>{bet.price_verification && <span className={/differ/i.test(bet.price_verification) ? "text-loss" : /verified/i.test(bet.price_verification) && !/un/i.test(bet.price_verification) ? "text-win" : "text-primary"}> · {bet.price_verification.replace(/_/g, " ")}</span>}</Field>}
            {!bet.is_parlay && <Field label="Event start">{bet.commence_time ? <>{fmtDate(bet.commence_time, timezone)}{!started && <span className="ml-1 text-primary">(upcoming)</span>}</> : <span className="text-muted-foreground">not matched yet</span>}</Field>}
            {bet.week != null && <Field label="Week">{bet.league} week {bet.week}</Field>}
            {!bet.is_parlay && <Field label="Season">{bet.season} · {bet.season_type}</Field>}
            {!bet.is_parlay && <Field label="Market">{bet.market_key}{bet.side ? ` · ${bet.side}` : ""}</Field>}
            <Field label={bet.odds_taken != null ? "Verified price" : "Recorded price"}>{bet.verified_odds === null ? <span className="text-primary">awaiting line</span> : <>{odds(bet.verified_odds)} {bet.line_status === "found" ? <span className="text-muted-foreground">(verified market)</span> : <span className="text-primary" data-testid="text-manual-unverified">(manual · unverified, not eligible for units)</span>}</>}</Field>
            {Boolean(bet.matching_flags?.length) && <Field label="Verification flags"><span className="text-loss">{bet.matching_flags?.join(" · ")}</span></Field>}
            {bet.verified_book && <Field label="Verified bookmaker">{bet.verified_book}</Field>}
            {bet.verified_snapshot_time && <Field label="Historical snapshot">{fmtDate(bet.verified_snapshot_time, timezone)}</Field>}
            {bet.reference_result != null && <Field label="Original hand grade"><span className="uppercase" data-testid="text-reference-result">{bet.reference_result}</span> <span className="text-muted-foreground">(reference, read-only)</span></Field>}
            <Field label="Ledger stake">1.00u flat (official){bet.units != null && bet.units !== 1 ? <span className="text-muted-foreground" data-testid="text-units"> · creator sized {bet.units}u</span> : null}</Field>
            {bet.automation_status && bet.automation_status !== "manual" && <Field label="Automation">{bet.automation_status.replace(/_/g, " ")}</Field>}
            {bet.automatic_result != null && <Field label="Automatic grade"><span className="uppercase">{bet.automatic_result}</span>{bet.settlement_review_status ? <span className="text-muted-foreground"> · review {bet.settlement_review_status.replace(/_/g, " ")}</span> : null}</Field>}
            {bet.current_odds != null && <Field label="Current price">
              <MovementLine bet={bet} timezone={timezone} />
            </Field>}
            <Field label="Closing price">{bet.closing_odds == null ? <span className="text-muted-foreground">Not collected</span> : odds(bet.closing_odds)}</Field>
            <Field label="Closing line value">{bet.clv_pct == null ? <span className="text-muted-foreground">Not available</span> : `${bet.clv_pct > 0 ? "+" : ""}${bet.clv_pct.toFixed(2)}%`}</Field>
            {bet.settled_at && <Field label="Graded">{fmtDate(bet.settled_at, timezone)}{bet.settlement_source ? ` · ${bet.settlement_source}` : ""}</Field>}
          </div>

          {bet.is_parlay && (
            <div className="mt-6 space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Legs</div>
              {legs.map((l, i) => <LegCard key={l.id} leg={l} index={i} />)}
            </div>
          )}

          {bet.notes && (
            <div className="mt-6 rounded-[5px] border-l-2 border-primary bg-muted/40 p-3 text-sm">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Notes</div>
              {bet.notes}
            </div>
          )}

          <div className="mt-6 space-y-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Source</div>
            {bet.source_url ? (
              <a href={bet.source_url} target="_blank" rel="noreferrer noopener" className="num flex items-center gap-2 break-all text-sm text-primary hover:underline" data-testid="link-source">
                <ExternalLink className="h-3.5 w-3.5 shrink-0" /> {bet.source_url}
              </a>
            ) : (
              <p className="text-sm text-muted-foreground">No source link was recorded.</p>
            )}
            {bet.source_screenshot && bet.source_screenshot.startsWith("https://") && (
              <a href={bet.source_screenshot} target="_blank" rel="noreferrer noopener" data-testid="link-screenshot">
                <img src={bet.source_screenshot} alt="Source screenshot supplied with this pick" loading="lazy" className="max-h-96 w-full rounded-[5px] border object-contain" />
              </a>
            )}
          </div>
        </div>
      </article>

      <section className="rise space-y-3">
        <h2 className="display flex items-center gap-2 text-lg font-bold">
          <History className="h-4 w-4 text-primary" /> Public audit log
        </h2>
        {audit.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No changes since this pick was recorded on {fmtDate(bet.created_at, timezone)}.</p>
        ) : (
          <ol className="relative space-y-3 border-l pl-5">
            {audit.map((a) => (
              <li key={a.id} className="relative" data-testid={`row-audit-${a.id}`}>
                <span className="absolute -left-[25px] top-1.5 h-2 w-2 rounded-full bg-primary" />
                <div className="num text-[11px] text-muted-foreground">
                  {fmtDate(a.changed_at, timezone)} · {a.changed_by}
                  {a.bet_id !== bet.id && ` · leg #${a.bet_id}`}
                </div>
                <div className="mt-0.5 text-sm">
                  <span className="num font-semibold">{a.field}</span>
                  {(a.old_value !== null || a.new_value !== null) && (
                    <span className="num text-muted-foreground">
                      {" "}
                      <span className="line-through">{a.old_value ?? "empty"}</span> {"\u2192"} <span className="text-foreground">{a.new_value ?? "empty"}</span>
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-sm text-muted-foreground">"{a.reason}"</div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
