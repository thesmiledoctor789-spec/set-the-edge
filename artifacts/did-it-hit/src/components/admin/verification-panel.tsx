import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Braces, CheckCircle2, CircleDollarSign, Database, FlaskConical, KeyRound, ScanSearch, TimerReset } from "lucide-react";
import {
  getGetVerificationCacheQueryKey,
  getGetVerificationQueryKey,
  useCorrectVerification,
  useDryRunVerification,
  useGetVerification,
  useGetVerificationCache,
  useRunVerification,
  useUpdateVerificationLimits,
} from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, ErrorState, RowsSkeleton, Segmented } from "@/components/bits";
import { useToast } from "@/hooks/use-toast";
import { invalidateAll } from "@/lib/admin";
import { errMsg, fmtDate, odds } from "@/lib/format";
import { usePrefs } from "@/components/prefs";
import { cn } from "@/lib/utils";

type Candidate = { player: string; team: string; position: string; score: number };
type Row = {
  bet_id: number; creator: string; player: string; week: number | string; season: string; posted_at: string;
  reference_result: string | null; result: string | null; team: string | null; opponent: string | null; game: string | null;
  kickoff: string | null; flags: string[]; excluded: boolean; reviewed: boolean; candidates: Candidate[];
  line_status: string; verified_odds: number | null; verified_book: string | null; snapshot_time: string | null;
  closing_odds: number | null; clv_pct: number | null;
};
type Report = {
  id: number | null; status: "empty" | "ready" | "running" | "complete" | "failed" | "paused"; rows: Row[];
  estimate: { posted_times: number; event_groups: number; base_credits: number; max_credits: number; closing_credits: number; fallback_groups: number };
  usage: { spent: number; used: number | null; remaining: number | null; cache_hits: number };
  progress: { completed: number; total: number };
  summary: { found: number; not_found: number; flagged: number };
  sources: { roster: string; schedule: string };
  errors: string[]; key_configured: boolean; action?: string;
  caps?: { opening: number; closing: number }; approved_cap?: number; test_bet_id?:number;
};
type Action = "test" | "all" | "closing";
const CONFIRM = "APPROVE PAID LOOKUP" as const;

const HOLD = /fuzzy player match|ambiguous player match/i;
const needsReview = (r: Row) => !r.reviewed && r.flags.some((f) => HOLD.test(f));
const isFound = (r: Row) => r.verified_odds != null || r.line_status === "found";
const testable = (r: Row) => !r.excluded && !needsReview(r) && !isFound(r);
const NFL_TEAMS = ["ARI","ATL","BAL","BUF","CAR","CHI","CIN","CLE","DAL","DEN","DET","GB","HOU","IND","JAX","KC","LA","LAC","LV","MIA","MIN","NE","NO","NYG","NYJ","PHI","PIT","SEA","SF","TB","TEN","WAS"];

export function VerificationPanel() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { timezone } = usePrefs();
  const q = useGetVerification({
    query: {
      queryKey: getGetVerificationQueryKey(),
      refetchInterval: (query) => ((query.state.data as Report | undefined)?.status === "running" ? 2500 : false),
    },
  });
  const report = q.data as unknown as Report | undefined;
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"flagged" | "all" | "found" | "excluded">("flagged");
  const [selected, setSelected] = useState<number | null>(null);
  const [approve, setApprove] = useState<Action | null>(null);
  const [correcting, setCorrecting] = useState<Row | null>(null);

  const onReport = (r: unknown) => {
    qc.setQueryData(getGetVerificationQueryKey(), r);
    invalidateAll(qc);
    setError(null);
  };
  const dry = useDryRunVerification({ mutation: { onSuccess: (r) => { onReport(r); toast({ title: "Dry run complete", description: "Free roster and schedule matching. No credits used." }); }, onError: (e) => setError(errMsg(e)) } });

  const rows = useMemo(() => {
    const all = [...(report?.rows ?? [])].sort((a, b) => Number(needsReview(b)) - Number(needsReview(a)) || Number(b.flags.length > 0) - Number(a.flags.length > 0));
    return all.filter((r) => filter === "all" || (filter === "flagged" ? r.flags.length > 0 : filter === "excluded" ? r.excluded : r.verified_odds != null));
  }, [report, filter]);

  if (q.isLoading) return <RowsSkeleton rows={6} />;
  if (q.isError || !report) return <ErrorState title="Verification unavailable" message={errMsg(q.error)} onRetry={() => q.refetch()} />;

  const running = report.status === "running";
  const busy = running || dry.isPending;
  const paidOff = !report.key_configured || !report.id || busy;
  const sel = report.rows.find((r) => r.bet_id === selected) ?? null;
  const pct = report.progress.total ? Math.round((report.progress.completed / report.progress.total) * 1000) / 10 : 0;

  return (
    <div className="space-y-6" data-testid="panel-verification">
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="overflow-hidden rounded-md border bg-card">
          <div className="flex items-center justify-between bg-primary px-5 py-2.5 text-primary-foreground">
            <span className="num text-[11px] font-bold uppercase tracking-[0.25em]">Verify pending lines · NFL</span>
            <span className="num text-[11px] font-bold uppercase tracking-[0.2em]" data-testid="status-verification">{report.status}{report.id ? ` · run #${report.id}` : ""}</span>
          </div>
          <div className="perf bg-primary" />
          <div className="space-y-4 p-5">
            <p className="text-sm text-muted-foreground">
              Step 1 is free: match each pending pick to its weekly roster team and game. Nothing paid ever runs on its own. Every Odds API call below needs a typed approval and a credit ceiling you choose. Original hand grades are never overwritten.
            </p>
            {!report.key_configured && (
              <div className="flex items-start gap-2 rounded-[5px] border border-primary/50 bg-primary/5 p-3 text-sm" data-testid="text-key-missing">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <span>Paid lookups are off. Configure <code className="num rounded bg-muted px-1">ODDS_API_KEY</code> securely in the Secrets panel and restart the API server. The free dry run still works.</span>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => dry.mutate()} disabled={busy} data-testid="button-dry-run">
                <ScanSearch className="mr-1.5 h-4 w-4" /> {dry.isPending ? "Matching..." : report.id ? "Re-run free dry run" : "Free dry run"}
              </Button>
              <Button variant="outline" disabled={paidOff || !sel || !testable(sel)} onClick={() => setApprove("test")} data-testid="button-test-one">
                <FlaskConical className="mr-1.5 h-4 w-4" /> Test one pick
              </Button>
              <Button variant="outline" disabled={paidOff} onClick={() => setApprove("all")} data-testid="button-run-all">
                <CircleDollarSign className="mr-1.5 h-4 w-4" /> Run all
              </Button>
              <Button variant="outline" disabled={paidOff || report.summary.found === 0} onClick={() => setApprove("closing")} data-testid="button-closing">
                <TimerReset className="mr-1.5 h-4 w-4" /> Closing lines
              </Button>
              {["paused","failed"].includes(report.status) && report.action && <Button disabled={paidOff} onClick={() => setApprove(report.action as Action)} data-testid="button-resume-verification">Resume {report.action} run</Button>}
            </div>
            <p className="num text-[11px] text-muted-foreground">
              {sel ? `Selected #${sel.bet_id} ${sel.player}${sel.excluded ? " (excluded, cannot test)" : needsReview(sel) ? " (resolve player match first)" : isFound(sel) ? " (line already found)" : !sel.team ? " (no roster team: fallback search across week games)" : sel.line_status === "not_found" ? " (rerun uses cache where available)" : ""}` : "Select an eligible pick below to enable Test one pick."}
              {report.summary.found === 0 && " · Closing lines unlock after lines are found."}
            </p>
            {error && <p className="flex items-start gap-2 text-sm text-loss" data-testid="text-verification-error"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
          </div>
        </div>

        <div className="rounded-md border bg-card p-5" data-testid="panel-verification-usage">
          <h3 className="display flex items-center gap-2 text-lg font-bold"><Database className="h-4 w-4 text-primary" /> Progress and usage</h3>
          <p className="mt-2 text-sm">Status: {report.status}{report.approved_cap != null && ` · Run cap ${report.approved_cap} credits`}</p>
          <CreditCaps key={`${report.caps?.opening}-${report.caps?.closing}`} report={report} disabled={busy} onSaved={() => q.refetch()} />
          <div className="mt-3">
            <div className="num flex justify-between text-xs"><span>{report.progress.completed} / {report.progress.total} lookups</span><span>{pct}%</span></div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted"><div className={cn("h-full origin-left bg-primary transition-transform", running && "animate-pulse")} style={{ transform: `scaleX(${pct / 100})` }} /></div>
          </div>
          <dl className="num mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Spent this run</dt><dd className="text-right font-bold" data-testid="text-spent">{report.usage.spent}</dd>
            <dt className="text-muted-foreground">Cache hits</dt><dd className="text-right" data-testid="text-cache-hits">{report.usage.cache_hits}</dd>
            <dt className="text-muted-foreground">Account used</dt><dd className="text-right">{report.usage.used ?? "-"}</dd>
            <dt className="text-muted-foreground">Remaining</dt><dd className="text-right" data-testid="text-remaining">{report.usage.remaining ?? "-"}</dd>
          </dl>
          <div className="mt-4 space-y-1 border-t pt-3 text-[11px] text-muted-foreground">
            <div className="num break-all">Roster: {report.sources.roster || "not fetched"}</div>
            <div className="num break-all">Schedule: {report.sources.schedule || "not fetched"}</div>
          </div>
          {report.errors.length > 0 && (
            <ul className="mt-3 space-y-0.5 rounded-[5px] border border-loss/40 bg-loss/5 p-2.5 text-xs text-loss" data-testid="list-verification-errors">
              {report.errors.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          )}
        </div>
      </div>

      {report.id && (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-7">
          {([["Posted times", report.estimate.posted_times, ""], ["Event groups", report.estimate.event_groups, ""], ["Base credits", report.estimate.base_credits, "text-primary"], ["Worst case", report.estimate.max_credits, "text-loss"], ["Closing est.", report.estimate.closing_credits, ""], ["Found", report.summary.found, "text-win"], ["Flagged", report.summary.flagged, report.summary.flagged ? "text-loss" : ""]] as const).map(([l, v, c]) => (
            <div key={l} className="bg-card p-3">
              <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">{l}</div>
              <div className={cn("num text-2xl font-extrabold", c)} data-testid={`text-est-${l.toLowerCase().replace(/ /g, "-")}`}>{v}</div>
            </div>
          ))}
          <p className="num col-span-full bg-card px-3 py-2 text-[11px] text-muted-foreground">Base = {report.estimate.posted_times} posted timestamps + {report.estimate.event_groups} matched game groups x 10. Fallback for {report.estimate.fallback_groups} no-team posts is not in base; worst case allows up to 16 NFL events per fallback post and 13 hourly snapshots per group. Closing lines are approved separately.</p>
        </div>
      )}

      {report.status === "empty" || report.rows.length === 0 ? (
        <EmptyState title="No dry run yet" body="Run the free dry run to match pending picks to games. It costs nothing." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <Segmented testId="filter-verification" value={filter} onChange={setFilter} options={[{ value: "flagged", label: `Flagged ${report.summary.flagged}` }, { value: "all", label: "All" }, { value: "found", label: `Found ${report.summary.found}` }, { value: "excluded", label: "Excluded" }]} />
            </div>
            {rows.length === 0 ? <EmptyState title="Nothing in this view" /> : (
              <div className="max-h-[65dvh] overflow-auto rounded-md border bg-card">
                {rows.map((r) => (
                  <div key={r.bet_id} role="button" tabIndex={0} onClick={() => setSelected(r.bet_id)} onKeyDown={(e) => e.key === "Enter" && setSelected(r.bet_id)}
                    className={cn("cursor-pointer border-b px-3 py-2.5 last:border-b-0 hover:bg-muted/40", needsReview(r) && "bg-loss/5", selected === r.bet_id && "outline outline-2 -outline-offset-2 outline-primary")} data-testid={`row-verify-${r.bet_id}`}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="num text-xs text-muted-foreground">#{r.bet_id}</span>
                      <span className="text-sm font-semibold">{r.player}</span>
                      <span className="num text-xs text-muted-foreground">{r.creator} · wk {r.week} · {r.season}</span>
                      {r.excluded && <span className="num rounded-[3px] border border-loss px-1.5 text-[10px] font-bold uppercase text-loss">excluded</span>}
                      {r.reviewed && <span className="num rounded-[3px] border border-win/50 px-1.5 text-[10px] font-bold uppercase text-win">reviewed</span>}
                      <span className="num ml-auto text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{r.line_status}</span>
                    </div>
                    <div className="num mt-0.5 text-[11px] text-muted-foreground">
                      {r.game ?? "no game"} · {r.team ? `team ${r.team}` : "no team"} · {r.kickoff ? `KO ${fmtDate(r.kickoff, timezone)}` : "no kickoff"} · posted {fmtDate(r.posted_at, timezone)}
                    </div>
                    <div className="num mt-0.5 text-[11px]">
                      {r.verified_odds != null ? <span className="text-win">{odds(r.verified_odds)} {r.verified_book} @ {r.snapshot_time ? fmtDate(r.snapshot_time, timezone) : "?"}</span> : <span className="text-muted-foreground">no verified price</span>}
                      {r.closing_odds != null && <span> · close {odds(r.closing_odds)}{r.clv_pct != null ? ` · CLV ${r.clv_pct.toFixed(1)}%` : ""}</span>}
                      <span className="text-muted-foreground"> · hand grade {r.reference_result ?? "none"}</span>
                    </div>
                    {r.flags.length > 0 && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {r.flags.map((f) => <span key={f} className="num rounded-[3px] bg-loss/10 px-1.5 text-[10px] font-semibold text-loss">{f}</span>)}
                        {!isFound(r) && <button className="num ml-1 text-[11px] font-bold uppercase text-primary underline" onClick={(e) => { e.stopPropagation(); setCorrecting(r); }} data-testid={`button-correct-${r.bet_id}`}>Correct match</button>}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          <CacheViewer row={sel} status={report.status} />
        </div>
      )}

      {approve && report.id && <ApproveDialog action={approve} report={report} row={sel} onClose={() => setApprove(null)} onDone={onReport} />}
      {correcting && <CorrectDialog row={correcting} onClose={() => setCorrecting(null)} onDone={(r) => { onReport(r); setCorrecting(null); }} />}
    </div>
  );
}

function CreditCaps({report,disabled,onSaved}:{report:Report;disabled:boolean;onSaved:()=>void}) {
  const save=useUpdateVerificationLimits();
  const [opening,setOpening]=useState(String(report.caps?.opening??1200));
  const [closing,setClosing]=useState(String(report.caps?.closing??1100));
  const [error,setError]=useState("");
  const valid=[opening,closing].every(x=>x.trim()!==""&&Number.isSafeInteger(Number(x))&&Number(x)>=0);
  return <div className="my-3 space-y-2 rounded border p-3 text-xs">
    <p className="font-semibold">Saved hard caps per run</p>
    <label className="block">Opening credits<Input aria-label="Opening credit hard cap" inputMode="numeric" value={opening} onChange={e=>setOpening(e.target.value)} disabled={disabled}/></label>
    <label className="block">Closing credits<Input aria-label="Closing credit hard cap" inputMode="numeric" value={closing} onChange={e=>setClosing(e.target.value)} disabled={disabled}/></label>
    <p>Saving a higher cap does not start or resume a paid run. Approval is still required. Resuming retains the run's cumulative spend.</p>
    <Button size="sm" variant="outline" disabled={disabled||!valid||save.isPending} onClick={()=>save.mutate({data:{opening:Number(opening),closing:Number(closing)}},{onSuccess:()=>{setError("");onSaved();},onError:e=>setError(errMsg(e))})}>Save hard caps</Button>
    {error&&<p className="text-loss">{error}</p>}
  </div>;
}

function ApproveDialog({ action, report, row, onClose, onDone }: { action: Action; report: Report; row: Row | null; onClose: () => void; onDone: (r: unknown) => void }) {
  const { toast } = useToast();
  const run = useRunVerification();
  const e = report.estimate;
  const resuming=["paused","failed"].includes(report.status)&&report.action===action;
  const testRow=resuming?report.rows.find(x=>x.bet_id===report.test_bet_id):row;
  const defaults = { test: 11, all: report.caps?.opening ?? 1200, closing: report.caps?.closing ?? 1100 };
  const [budget, setBudget] = useState(String(defaults[action]));
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const n = Number(budget);
  const hardCap=action==="closing"?(report.caps?.closing??1100):(report.caps?.opening??1200);
  const valid = budget.trim() !== "" && Number.isSafeInteger(n) && n >= (resuming?report.usage.spent:0) && n <= hardCap;
  const title = action === "test" ? `Test one pick${testRow ? ` · #${testRow.bet_id} ${testRow.player}` : ""}` : action === "all" ? "Run all pending lookups" : "Fetch closing lines";
  const go = () => run.mutate(
    { data: { run_id: report.id!, action, bet_id: action === "test" ? testRow?.bet_id : undefined, approved_credits: n, resume:resuming, confirmation: CONFIRM } },
    { onSuccess: (r) => { onDone(r); toast({ title: "Paid lookup started", description: `Ceiling ${n} credits.` }); onClose(); }, onError: (x) => setErr(errMsg(x)) },
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="display">{title}</DialogTitle>
          <DialogDescription>{resuming?"Resume this run, retaining credits already spent and all cached responses. The cap is a total, not an additional allowance. ":""}This spends Odds API credits. The server pauses before the next request would exceed your cap.</DialogDescription>
        </DialogHeader>
        <dl className="num grid grid-cols-2 gap-y-1.5 rounded-[5px] border bg-muted/30 p-3 text-sm">
          {action === "test" && <><dt className="text-muted-foreground">Typical single pick</dt><dd className="text-right font-bold">~11 credits</dd></>}
          {action === "all" && <>
            <dt className="text-muted-foreground">Base estimate</dt><dd className="text-right font-bold text-primary" data-testid="text-approve-base">{e.base_credits}</dd>
            <dt className="text-muted-foreground">Worst case (retries, fallback)</dt><dd className="text-right font-bold text-loss" data-testid="text-approve-max">{e.max_credits}</dd>
            <dt className="text-muted-foreground">Fallback posts (provisional)</dt><dd className="text-right">{e.fallback_groups}</dd>
            <dt className="text-muted-foreground">Event groups / posted times</dt><dd className="text-right">{e.event_groups} / {e.posted_times}</dd>
          </>}
          {action === "closing" && <><dt className="text-muted-foreground">Closing estimate</dt><dd className="text-right font-bold">{e.closing_credits}</dd><dt className="text-muted-foreground">Lines found</dt><dd className="text-right">{report.summary.found}</dd></>}
          <dt className="text-muted-foreground">Remaining on key</dt><dd className="text-right">{report.usage.remaining ?? "unknown"}</dd>
        </dl>
        {(action === "all" || (action === "test" && row && !row.team)) && (
          <p className="rounded-[5px] border border-primary/40 bg-primary/5 p-2.5 text-xs" data-testid="text-fallback-note">
            Base covers posted timestamps plus 10 per matched game group. Hourly retries only happen when the entire market is absent, never for a missing player in an existing market. The worst case is not your budget: your saved hard cap always applies.
          </p>
        )}
        <label className="space-y-1">
          <span className="num text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Approved credit ceiling (saved hard cap: {hardCap})</span>
          <Input className="num" inputMode="numeric" value={budget} onChange={(x) => setBudget(x.target.value)} data-testid="input-approved-credits" />
        </label>
        {action === "all" && <Button size="sm" variant="outline" onClick={() => setBudget(String(hardCap))}>Use saved cap {hardCap}</Button>}
        <p className="text-sm">Type <code className="num rounded bg-muted px-1 font-bold">{CONFIRM}</code> to confirm.</p>
        <Input className="num" value={typed} onChange={(x) => setTyped(x.target.value)} data-testid="input-approve-confirm" />
        {err && <p className="text-sm text-loss" data-testid="text-approve-error">{err}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!valid || typed !== CONFIRM || run.isPending || (action === "test" && !testRow)} onClick={go} data-testid="button-approve-run">{run.isPending ? "Starting..." : `${resuming?"Resume with total cap":"Approve"} ${valid ? n : "?"} credits`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CorrectDialog({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: (r: unknown) => void }) {
  const correct = useCorrectVerification();
  const MANUAL = "manual";
  const [pick, setPick] = useState(row.candidates.length ? "0" : MANUAL);
  const [player, setPlayer] = useState(row.player);
  const [team, setTeam] = useState(row.team ?? "");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const c = pick === MANUAL ? { player: player.trim(), team } : row.candidates[Number(pick)];
  const label = "num text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="display">Correct match · #{row.bet_id}</DialogTitle>
          <DialogDescription>The server checks the player and team against the week {row.week} roster and saves a reusable player alias. Future picks use that player's team for their own week, including trades. The reason is public. This clears the player match hold, not a pre-post exclusion.</DialogDescription>
        </DialogHeader>
        <label className="space-y-1">
          <span className={label}>Candidate</span>
          <select className="num h-9 w-full rounded-md border bg-background px-2 text-sm" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="select-candidate">
            {row.candidates.map((x, i) => <option key={i} value={String(i)}>{x.player} · {x.team} · {x.position} · {(x.score * 100).toFixed(1)}%</option>)}
            <option value={MANUAL}>Enter player and team manually</option>
          </select>
        </label>
        {pick === MANUAL && (
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <label className="space-y-1"><span className={label}>Roster name</span><Input value={player} onChange={(e) => setPlayer(e.target.value)} data-testid="input-correct-player" /></label>
            <label className="space-y-1"><span className={label}>Team</span>
              <select className="num h-9 w-full rounded-md border bg-background px-2 text-sm" value={team} onChange={(e) => setTeam(e.target.value)} data-testid="select-correct-team">
                <option value="">Choose</option>
                {NFL_TEAMS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
        )}
        <label className="space-y-1">
          <span className={label}>Public reason</span>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Creator meant the Bills WR, confirmed in post" data-testid="input-correct-reason" />
        </label>
        {row.excluded && <p className="text-xs text-loss">This pick stays excluded: the game started before it was posted.</p>}
        {err && <p className="text-sm text-loss">{err}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!c?.player || !c.team || !reason.trim() || correct.isPending} onClick={() => correct.mutate({ data: { bet_id: row.bet_id, player: c.player, team: c.team, reason: reason.trim() } }, { onSuccess: onDone, onError: (e) => setErr(errMsg(e)) })} data-testid="button-save-correction">
            <CheckCircle2 className="mr-1.5 h-4 w-4" /> {correct.isPending ? "Saving..." : "Apply correction"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CacheViewer({ row, status }: { row: Row | null; status:string }) {
  const id = row?.bet_id ?? 0;
  const q = useGetVerificationCache(id, { query: { enabled: !!row, queryKey: [...getGetVerificationCacheQueryKey(id),status,row?.snapshot_time,row?.closing_odds] } });
  const [view, setView] = useState<"prices" | "snapshots">("prices");
  const data = q.data as { prices?: unknown; snapshots?: unknown } | undefined;
  return (
    <div className="rounded-md border bg-card p-4" data-testid="panel-cache">
      <h3 className="display flex items-center gap-2 text-lg font-bold"><Braces className="h-4 w-4 text-primary" /> Raw cache</h3>
      {!row ? <p className="mt-2 text-sm text-muted-foreground">Select a pick to inspect every book price and the raw cached snapshot JSON. Reading the cache is free.</p>
        : q.isLoading ? <div className="mt-3"><RowsSkeleton rows={4} /></div>
        : q.isError ? <ErrorState message={errMsg(q.error)} onRetry={() => q.refetch()} />
        : (
          <div className="mt-2 space-y-2">
            <div className="num text-xs text-muted-foreground">#{row.bet_id} · {row.player} · {row.game ?? "no game"}</div>
            <Segmented testId="tab-cache" value={view} onChange={setView} options={[{ value: "prices", label: "All book prices" }, { value: "snapshots", label: "Snapshots" }]} />
            <pre className="num max-h-[55dvh] overflow-auto rounded-[5px] border bg-muted/30 p-3 text-[11px] leading-relaxed" data-testid="text-cache-json">{JSON.stringify(data?.[view] ?? null, null, 2)}</pre>
          </div>
        )}
    </div>
  );
}
