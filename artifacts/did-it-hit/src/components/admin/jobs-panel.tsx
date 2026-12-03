import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Gavel, PauseCircle, Play, Radio } from "lucide-react";
import {
  getGetJobsQueryKey,
  getGetVerificationQueryKey,
  useGetVerification,
  useApproveJob,
  useGetJobs,
  useReviewSettlement,
  useSettleNow,
  useRegradeSettled,
  useUpdateMovement,
  SettlementDecisionResult,
  type JobSummary,
  type SettlementReview,
} from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { EmptyState, ErrorState } from "@/components/bits";
import { usePrefs } from "@/components/prefs";
import { invalidateAll } from "@/lib/admin";
import { errMsg, fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const isPaused = (j: JobSummary) => j.status === "awaiting_approval";
const canApprove = (j: JobSummary) => j.kind !== "settlement" && (j.status === "awaiting_approval" || j.status === "failed");
type Caps = { opening: number; closing: number } | null;
const limitFor = (j: JobSummary, caps: Caps) => (caps ? (j.kind === "closing" ? caps.closing : caps.opening) : null);

export function JobsAlertBanner({ onOpen }: { onOpen: () => void }) {
  const { data } = useGetJobs({ query: { queryKey: getGetJobsQueryKey(), refetchInterval: 5_000 } });
  if (!data) return null;
  const waiting = data.jobs.filter(isPaused).length;
  const failing = data.jobs.filter((j) => j.status === "failed" && j.failures >= 2).length;
  if (!waiting && !failing) return null;
  return (
    <div className="rise flex flex-wrap items-center justify-between gap-3 rounded-md border-2 border-dashed border-primary/60 bg-primary/5 px-4 py-2.5 text-sm" data-testid="banner-jobs-alert">
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-primary" />
        <span>
          {waiting > 0 && <><span className="num font-bold">{waiting}</span> job{waiting === 1 ? "" : "s"} paused, awaiting credit approval. </>}
          {failing > 0 && <span className="text-loss"><span className="num font-bold">{failing}</span> job{failing === 1 ? "" : "s"} failing repeatedly.</span>}
        </span>
      </div>
      <Button size="sm" variant="outline" onClick={onOpen} data-testid="button-open-jobs">Open Jobs</Button>
    </div>
  );
}

export function JobsPanel() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, isError, error, refetch } = useGetJobs({ query: { queryKey: getGetJobsQueryKey(), refetchInterval: 5_000 } });
  const settle = useSettleNow();
  const regrade = useRegradeSettled();
  const ver = useGetVerification({ query: { queryKey: getGetVerificationQueryKey() } });
  const rawCaps = (ver.data as { caps?: { opening?: unknown; closing?: unknown } } | undefined)?.caps;
  const caps: Caps = rawCaps && typeof rawCaps.opening === "number" && typeof rawCaps.closing === "number" ? { opening: rawCaps.opening, closing: rawCaps.closing } : null;
  const refresh = () => qc.invalidateQueries({ queryKey: getGetJobsQueryKey() });

  if (isLoading) return <div className="space-y-3" data-testid="state-loading"><Skeleton className="h-24 w-full" /><Skeleton className="h-48 w-full" /><Skeleton className="h-32 w-full" /></div>;
  if (isError || !data) return <ErrorState title="Jobs unavailable" message={errMsg(error)} onRetry={() => refetch()} />;

  const failing = data.jobs.filter((j) => j.status === "failed" && j.failures >= 2);
  const paused = data.jobs.filter(isPaused);

  return (
    <div className="space-y-8" data-testid="panel-jobs">
      {(failing.length > 0 || data.alerts.length > 0) && (
        <div className="space-y-2" data-testid="alerts-jobs">
          {failing.map((j) => (
            <div key={`f${j.id}`} className="flex gap-3 rounded-md border-2 border-loss/50 bg-loss/5 p-4 text-sm" data-testid={`alert-failing-${j.id}`}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-loss" />
              <div><div className="font-semibold">{j.kind} has failed {j.failures} times in a row</div>{j.error && <p className="num text-xs text-muted-foreground">{j.error}</p>}</div>
            </div>
          ))}
          {data.alerts.map((a, i) => (
            <div key={i} className="flex gap-3 rounded-md border border-loss/40 bg-loss/5 p-3 text-sm" data-testid={`alert-${i}`}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-loss" /> <span>{a}</span>
            </div>
          ))}
        </div>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="display text-xl font-extrabold">Automatic NFL jobs</h2>
            <p className="text-sm text-muted-foreground">Polled every 5 seconds. Paid lookups only run inside approved credit caps.</p>
          </div>
          <Button size="sm" disabled={settle.isPending} data-testid="button-settle-now"
            onClick={() => settle.mutate(undefined, { onSuccess: (j) => { refresh(); toast({ title: "Settlement queued", description: `Free NFL grading job #${j.id} is ${j.status}.` }); }, onError: (e) => toast({ title: "Could not queue settlement", description: errMsg(e), variant: "destructive" }) })}>
            <Play className="mr-1 h-4 w-4" /> {settle.isPending ? "Queueing..." : "Settle now"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Settle now queues free NFL grading from final scores. It uses no odds credits.</p>
        <Button variant="outline" size="sm" disabled={regrade.isPending} onClick={()=>{
          if(!window.confirm("Re-grade settled NFL picks? Reference grades remain protected; disagreements require review."))return;
          regrade.mutate(undefined,{onSuccess:()=>{refresh();toast({title:"Explicit re-grade queued"});},onError:e=>toast({title:"Could not queue re-grade",description:errMsg(e),variant:"destructive"})});
        }}>Re-grade settled picks…</Button>
        {data.jobs.length === 0 ? <EmptyState title="No jobs have run yet" body="Jobs appear here once the scheduler creates them." /> : (
          <div className="grid gap-3 md:grid-cols-2">
            {data.jobs.map((j) => <JobCard key={j.id} job={j} caps={caps} capsLoading={ver.isLoading} onDone={refresh} />)}
          </div>
        )}
        {paused.length > 0 && <p className="num text-xs text-primary" data-testid="text-paused-count">{paused.length} job{paused.length === 1 ? "" : "s"} paused for approval</p>}
      </section>

      <MovementSection movementEnabled={data.movement_enabled} weekly={data.movement_weekly_estimate} hourly={data.movement_hourly_estimate} note={data.movement_estimate_note} onDone={refresh} />

      <section className="space-y-3">
        <h2 className="display flex items-center gap-2 text-xl font-extrabold"><Gavel className="h-5 w-5 text-primary" /> Settlement mismatches <span className="num text-sm font-normal text-muted-foreground">{data.reviews.length}</span></h2>
        <p className="text-sm text-muted-foreground">Automatic grades that disagree with the current result. The original hand grade is preserved as reference no matter what you decide. Your reason is published in the audit log.</p>
        {data.reviews.length === 0 ? <EmptyState title="No mismatches to review" body="Automatic grades currently agree with the record." /> : (
          <div className="space-y-3">{data.reviews.map((r) => <ReviewCard key={r.bet_id} review={r} onDone={() => { refresh(); invalidateAll(qc, r.bet_id); }} />)}</div>
        )}
      </section>
    </div>
  );
}

function Meter({ used, cap }: { used: number; cap: number }) {
  const p = cap > 0 ? Math.min(1, used / cap) : 0;
  return <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={cn("h-full origin-left", p >= 1 ? "bg-loss" : "bg-primary")} style={{ transform: `scaleX(${p})`, width: "100%" }} /></div>;
}

function JobCard({ job, caps, capsLoading, onDone }: { job: JobSummary; caps: Caps; capsLoading: boolean; onDone: () => void }) {
  const limit = limitFor(job, caps);
  const approvable = canApprove(job);
  const { timezone } = usePrefs();
  const { toast } = useToast();
  const approve = useApproveJob();
  const paused = isPaused(job);
  const [val, setVal] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const submit = () => {
    setErr(null);
    const n = Number(val);
    if (val.trim() === "" || !Number.isInteger(n) || n < 0) return setErr("Enter a whole number of credits.");
    if (n < job.credits_used) return setErr(`Cumulative approval cannot be below the ${job.credits_used} credits already used.`);
    if (limit != null && n > limit) return setErr(`Cannot exceed the saved ${job.kind === "closing" ? "closing" : "opening"} limit of ${limit} credits.`);
    approve.mutate({ id: job.id, data: { approved_credits: n } }, {
      onSuccess: (j) => { setVal(""); onDone(); toast({ title: "Job approved", description: `Job #${j.id} may use up to ${n} credits total.` }); },
      onError: (e) => setErr(errMsg(e)),
    });
  };
  return (
    <div className={cn("rounded-md border bg-card p-4", paused && "border-2 border-dashed border-primary/60", job.failures >= 2 && "border-loss/50")} data-testid={`card-job-${job.id}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="num text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground">Job #{job.id}</div>
          <div className="display text-lg font-bold">{job.kind}</div>
        </div>
        <span className={cn("num inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-widest", paused ? "border-primary/60 text-primary" : job.failures >= 2 ? "border-loss/50 text-loss" : "text-muted-foreground")} data-testid={`status-job-${job.id}`}>
          {paused && <PauseCircle className="h-3 w-3" />}{job.status.replace(/_/g, " ")}
        </span>
      </div>
      <div className="num mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <span className="text-muted-foreground">Last run</span><span className="text-right">{job.last_run ? fmtDate(job.last_run, timezone) : "never"}</span>
        <span className="text-muted-foreground">Next run</span><span className="text-right">{job.next_run ? fmtDate(job.next_run, timezone) : "not scheduled"}</span>
        <span className="text-muted-foreground">Processed</span><span className="text-right">{job.processed}</span>
        <span className="text-muted-foreground">Estimate</span><span className="text-right">{job.estimate} credits</span>
        <span className="text-muted-foreground">Failures</span><span className={cn("text-right", job.failures >= 2 && "font-bold text-loss")}>{job.failures}</span>
      </div>
      <div className="mt-3 space-y-1">
        <div className="num flex justify-between text-[11px]"><span className="text-muted-foreground">Credits used / cap</span><span data-testid={`text-credits-${job.id}`}>{job.credits_used} / {job.cap} approved</span></div>
        <Meter used={job.credits_used} cap={job.cap} />
      </div>
      {job.summary && <p className="num mt-2 text-xs" data-testid={`summary-job-${job.id}`}>{job.summary}</p>}
      {job.error && <details className="mt-2 text-loss" data-testid={`error-job-${job.id}`}>
        <summary className="cursor-pointer break-words text-xs">{job.error.split("\n")[0]}</summary>
        <pre className="num mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[11px]">{job.error}</pre>
      </details>}
      {approvable && (
        <div className="mt-4 border-t pt-3">
          <label className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground" htmlFor={`approve-${job.id}`}>Cumulative approved credits</label>
          <div className="mt-1 flex gap-2">
            <Input id={`approve-${job.id}`} className="num" type="number" inputMode="numeric" min={job.credits_used} max={limit ?? undefined} step={1} placeholder={limit != null ? `${Math.max(job.credits_used, job.cap)} to ${limit}` : String(job.cap)} value={val} onChange={(e) => setVal(e.target.value)} data-testid={`input-approve-${job.id}`} />
            <Button disabled={approve.isPending} onClick={submit} data-testid={`button-approve-${job.id}`}>{approve.isPending ? "Saving..." : job.status === "failed" ? "Resume" : "Approve"}</Button>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">Total budget for this job (currently {job.cap}), not an increment. {limit != null ? `Saved ${job.kind === "closing" ? "closing" : "opening"} limit: ${limit}.` : capsLoading ? "Loading saved limits..." : "Saved limits unavailable; the server will enforce them."} The server re-validates.</p>
          {err && <p className="mt-1 text-xs text-loss" data-testid={`text-approve-error-${job.id}`}>{err}</p>}
        </div>
      )}
    </div>
  );
}

function MovementSection({ movementEnabled, weekly, hourly, note, onDone }: { movementEnabled: boolean; weekly: number; hourly: number; note: string; onDone: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const update = useUpdateMovement();
  const [confirming, setConfirming] = useState(false);
  const set = (enabled: boolean) => update.mutate({ data: { enabled } }, {
    onSuccess: (s) => { qc.setQueryData(getGetJobsQueryKey(), s); onDone(); setConfirming(false); toast({ title: enabled ? "Line movement enabled" : "Line movement disabled" }); },
    onError: (e) => toast({ title: "Could not update movement", description: errMsg(e), variant: "destructive" }),
  });
  return (
    <section className="overflow-hidden rounded-md border bg-card" data-testid="panel-movement">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/30 px-5 py-3">
        <h2 className="display flex items-center gap-2 text-lg font-extrabold"><Radio className="h-4 w-4 text-primary" /> Line movement tracking</h2>
        <span className={cn("num rounded-[3px] border px-1.5 text-[10px] font-bold uppercase tracking-widest", movementEnabled ? "border-win/50 text-win" : "text-muted-foreground")} data-testid="status-movement">{movementEnabled ? "On" : "Off"}</span>
      </div>
      <div className="grid gap-5 p-5 sm:grid-cols-[auto_1fr]">
        <div>
          <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Estimated weekly cost</div>
          <div className="num text-4xl font-extrabold leading-none" data-testid="text-movement-weekly">{weekly}</div>
          <div className="num mt-1 text-xs text-muted-foreground">credits / week · {hourly} per hour</div>
        </div>
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">Projection based on currently open picks: each open pick is re-priced on a schedule until kickoff. More open picks means more credits. {note}</p>
          {movementEnabled ? (
            <Button variant="outline" disabled={update.isPending} onClick={() => set(false)} data-testid="button-movement-off">{update.isPending ? "Saving..." : "Turn off"}</Button>
          ) : confirming ? (
            <div className="rounded-[5px] border-2 border-dashed border-primary/60 p-3">
              <p className="font-semibold">Spend about <span className="num">{weekly}</span> credits per week on current prices?</p>
              <div className="mt-2 flex gap-2">
                <Button disabled={update.isPending} onClick={() => set(true)} data-testid="button-movement-confirm">{update.isPending ? "Enabling..." : "Enable"}</Button>
                <Button variant="outline" onClick={() => setConfirming(false)} data-testid="button-movement-cancel">Cancel</Button>
              </div>
            </div>
          ) : (
            <Button variant="outline" onClick={() => setConfirming(true)} data-testid="button-movement-on">Turn on...</Button>
          )}
        </div>
      </div>
    </section>
  );
}

const RESULTS = Object.values(SettlementDecisionResult);

function ReviewCard({ review: r, onDone }: { review: SettlementReview; onDone: () => void }) {
  const { toast } = useToast();
  const review = useReviewSettlement();
  const [result, setResult] = useState<string>("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const evidence = Object.entries(r.evidence ?? {});
  const submit = () => {
    setErr(null);
    if (!result) return setErr("Choose a result explicitly.");
    if (!reason.trim()) return setErr("A public reason is required.");
    review.mutate({ id: r.bet_id, data: { result: result as SettlementDecisionResult, reason: reason.trim() } }, {
      onSuccess: () => { setReason(""); setResult(""); onDone(); toast({ title: "Decision recorded", description: `Pick #${r.bet_id} updated. Hand grade preserved.` }); },
      onError: (e) => setErr(errMsg(e)),
    });
  };
  return (
    <div className="rounded-md border bg-card p-4" data-testid={`card-review-${r.bet_id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div><span className="font-semibold">{r.player}</span> <span className="text-sm text-muted-foreground">{r.game ?? "game not matched"}</span></div>
        <a href={`${import.meta.env.BASE_URL}bets/${r.bet_id}`} className="num text-xs text-primary hover:underline" data-testid={`link-review-bet-${r.bet_id}`}>#{r.bet_id} · {r.status}</a>
      </div>
      <div className="num mt-3 grid grid-cols-3 gap-px overflow-hidden rounded-[5px] border bg-border text-center text-xs">
        {[["Hand grade (kept)", r.reference_result ?? "none"], ["Current", r.current_result], ["Automatic", r.automatic_result]].map(([l, v]) => (
          <div key={l} className="bg-background p-2"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">{l}</div><div className="mt-0.5 font-bold uppercase">{v}</div></div>
        ))}
      </div>
      {evidence.length > 0 && (
        <details className="mt-2 text-xs"><summary className="cursor-pointer text-muted-foreground">Evidence</summary>
          <dl className="num mt-1 space-y-0.5">{evidence.map(([k, v]) => <div key={k} className="flex gap-2"><dt className="text-muted-foreground">{k}</dt><dd className="break-all">{typeof v === "object" ? JSON.stringify(v) : String(v)}</dd></div>)}</dl>
        </details>
      )}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {RESULTS.map((v) => (
          <button key={v} type="button" onClick={() => setResult(v)} data-testid={`button-result-${r.bet_id}-${v}`}
            className={cn("num rounded-[4px] border px-2.5 py-1 text-xs font-bold uppercase transition-colors", result === v ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary")}>{v}</button>
        ))}
      </div>
      <Input className="mt-2" placeholder="Public reason (shown in audit log)" value={reason} onChange={(e) => setReason(e.target.value)} data-testid={`input-reason-${r.bet_id}`} />
      {err && <p className="mt-1 text-xs text-loss" data-testid={`text-review-error-${r.bet_id}`}>{err}</p>}
      <Button className="mt-2" size="sm" disabled={review.isPending || !result || !reason.trim()} onClick={submit} data-testid={`button-review-${r.bet_id}`}>{review.isPending ? "Saving..." : "Record decision"}</Button>
    </div>
  );
}
