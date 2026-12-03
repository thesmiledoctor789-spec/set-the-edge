import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Gavel, Layers, Pencil, Trash2 } from "lucide-react";
import {
  getGetBetQueryKey,
  getListBetsQueryKey,
  useDeleteBet,
  useGetBet,
  useGetConfig,
  useListAdminBets,
  getListAdminBetsQueryKey,
  useListCreators,
  useUpdateBet,
  type Bet,
  type BetUpdate,
} from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { DemoTag, EmptyState, ErrorState, LeagueBadge, PL, ResultTag, RowsSkeleton, selectionLine } from "@/components/bits";
import { F, LegFields, Sel } from "@/components/admin/leg-fields";
import { betToDraft, diffLeg, isManualPrice, hasStarted, invalidateAll, validateLeg, type LegDraft } from "@/lib/admin";
import { errMsg, fmtDate, LEAGUES, odds, seasonOptions } from "@/lib/format";
import { usePrefs } from "@/components/prefs";
import { cn } from "@/lib/utils";

type Action = { kind: "grade" | "edit" | "delete" | "legs"; bet: Bet } | null;

export function PicksManager() {
  const { timezone } = usePrefs();
  const { data: creators } = useListCreators();
  const { data: config } = useGetConfig();
  const [creator, setCreator] = useState("all");
  const [result, setResult] = useState("all");
  const [league, setLeague] = useState("all");
  const [season, setSeason] = useState("all");
  const [seasonType, setSeasonType] = useState("all");
  const [action, setAction] = useState<Action>(null);
  const params = {
    ...(creator !== "all" ? { creator_id: Number(creator) } : {}),
    ...(result !== "all" ? { result } : {}),
    ...(league !== "all" ? { league } : {}),
    ...(season !== "all" ? { season } : {}),
    ...(seasonType !== "all" ? { season_type: seasonType } : {}),
  };
  const { data, isLoading, isError, error, refetch } = useListAdminBets({
    query: { queryKey: getListAdminBetsQueryKey(), refetchInterval: 30_000, refetchOnMount: "always" },
  });
  const bets = [...(data ?? [])].filter(b=>(creator==="all"||b.creator_id===Number(creator))&&(result==="all"||b.result===result)&&(league==="all"||b.league===league)&&(season==="all"||b.season===season)&&(seasonType==="all"||b.season_type===seasonType)).sort((a, b) => b.posted_at.localeCompare(a.posted_at));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Sel testId="filter-admin-creator" value={creator} onChange={setCreator} options={[{ value: "all", label: "All creators" }, ...(creators ?? []).map((c) => ({ value: String(c.id), label: c.name }))]} />
        <Sel testId="filter-admin-result" value={result} onChange={setResult} options={[{ value: "all", label: "Any result" }, ...["pending", "win", "loss", "push", "void"].map((r) => ({ value: r, label: r === "pending" ? "Open" : r }))]} />
        <Sel testId="filter-admin-league" value={league} onChange={setLeague} options={[{ value: "all", label: "All leagues" }, ...LEAGUES.map((l) => ({ value: l, label: l }))]} />
        <Sel testId="filter-admin-season" value={season} onChange={setSeason} options={[{value:"all",label:"All seasons"},...seasonOptions(config?.leagues).map(s=>({value:s,label:s}))]} />
        <Sel testId="filter-admin-season-type" value={seasonType} onChange={setSeasonType} options={[{value:"all",label:"All phases"},{value:"regular",label:"Regular"},{value:"postseason",label:"Postseason"}]} />
      </div>
      {isLoading ? (
        <RowsSkeleton />
      ) : isError ? (
        <ErrorState message={errMsg(error)} onRetry={() => refetch()} />
      ) : bets.length === 0 ? (
        <EmptyState title="No picks match" body="Record one from the New pick tab." />
      ) : (
        <div className="overflow-hidden rounded-md border bg-card">
          {bets.map((b) => (
            <div key={b.id} className={cn("row-hover flex flex-col gap-2 border-b px-3 py-3 last:border-b-0 sm:flex-row sm:items-center sm:px-4", b.deleted_at && "opacity-50")} data-testid={`row-admin-bet-${b.id}`}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span className="num">#{b.id}</span>
                  {b.is_parlay ? <LeagueBadge league="PARLAY" /> : <LeagueBadge league={b.league} />}
                  <span>{b.creator_name}</span>
                  {b.is_demo && <DemoTag />}
                  {hasStarted(b.commence_time) && <span className="num uppercase text-primary">started</span>}
                  {b.deleted_at && <span className="font-bold uppercase text-loss">removed</span>}
                </div>
                <div className="truncate font-semibold">{b.is_parlay ? `Parlay · ${b.event_name ?? ""}` : selectionLine(b)}</div>
                <div className="num truncate text-xs text-muted-foreground">{b.verified_odds === null ? "awaiting line" : odds(b.verified_odds)}{b.week != null ? ` · wk ${b.week}` : ""}{b.reference_result ? ` · ref ${b.reference_result}` : ""} · posted {fmtDate(b.posted_at, timezone)}</div>
              </div>
              <div className="flex items-center gap-2">
                <ResultTag result={b.result} />
                <PL value={b.profit} className="w-16 text-right text-sm" />
                {!b.deleted_at && (
                  <div className="flex gap-1">
                    {b.is_parlay ? (
                      <IconBtn label="Legs" onClick={() => setAction({ kind: "legs", bet: b })} testId={`button-legs-${b.id}`}><Layers className="h-3.5 w-3.5" /></IconBtn>
                    ) : (
                      <IconBtn label="Grade" onClick={() => setAction({ kind: "grade", bet: b })} testId={`button-grade-${b.id}`}><Gavel className="h-3.5 w-3.5" /></IconBtn>
                    )}
                    <IconBtn label="Edit" onClick={() => setAction({ kind: "edit", bet: b })} testId={`button-edit-${b.id}`}><Pencil className="h-3.5 w-3.5" /></IconBtn>
                    <IconBtn label="Remove" danger onClick={() => setAction({ kind: "delete", bet: b })} testId={`button-delete-${b.id}`}><Trash2 className="h-3.5 w-3.5" /></IconBtn>
                  </div>
                )}
                <Link href={`/bets/${b.id}`} className="grid h-8 w-8 place-items-center rounded-[4px] text-muted-foreground hover:text-primary" data-testid={`link-receipt-${b.id}`} aria-label="Open pick record">
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
      {action?.kind === "grade" && <GradeDialog bet={action.bet} onClose={() => setAction(null)} />}
      {action?.kind === "edit" && ((action.bet.import_batch_id != null || action.bet.line_status === "pending_lookup") ? <ImportedEditDialog bet={action.bet} onClose={() => setAction(null)} /> : <EditDialog bet={action.bet} onClose={() => setAction(null)} />)}
      {action?.kind === "delete" && <DeleteDialog bet={action.bet} onClose={() => setAction(null)} />}
      {action?.kind === "legs" && <LegsDialog bet={action.bet} onClose={() => setAction(null)} />}
    </div>
  );
}

function IconBtn({ children, label, onClick, danger, testId }: { children: ReactNode; label: string; onClick: () => void; danger?: boolean; testId: string }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} data-testid={testId} className={cn("grid h-8 w-8 place-items-center rounded-[4px] border transition-colors", danger ? "hover:border-loss hover:text-loss" : "hover:border-primary hover:text-primary")}>
      {children}
    </button>
  );
}

function useBetMutation(bet: Bet, onDone: () => void, label: string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const update = useUpdateBet();
  const [error, setError] = useState<string | null>(null);
  const run = (data: BetUpdate) => {
    setError(null);
    update.mutate(
      { id: bet.id, data },
      {
        onSuccess: () => {
          invalidateAll(qc, bet.id);
          if (bet.parent_bet_id) qc.invalidateQueries({ queryKey: getGetBetQueryKey(bet.parent_bet_id) });
          toast({ title: `${label} #${bet.id}` });
          onDone();
        },
        onError: (e) => setError(errMsg(e)),
      },
    );
  };
  return { run, error, setError, pending: update.isPending };
}

function GradeDialog({ bet, onClose }: { bet: Bet; onClose: () => void }) {
  const [result, setResult] = useState<string>(bet.result && bet.result !== "pending" ? bet.result : "win");
  const [reason, setReason] = useState("");
  const m = useBetMutation(bet, onClose, "Graded");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="display">Grade #{bet.id}</DialogTitle>
          <DialogDescription>{selectionLine(bet)} · {bet.event_name ?? "game not matched"} · {bet.verified_odds === null ? "awaiting line, grade counts toward W-L only" : odds(bet.verified_odds)}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-4 gap-1.5">
          {(["win", "loss", "push", "void"] as const).map((r) => (
            <button key={r} onClick={() => setResult(r)} data-testid={`button-result-${r}`} className={cn("num rounded-[4px] border py-3 text-xs font-bold uppercase tracking-widest transition-colors", result === r ? (r === "win" ? "border-win bg-win/15 text-win" : r === "loss" ? "border-loss bg-loss/15 text-loss" : "border-primary bg-primary/10 text-primary") : "hover:border-foreground/30")}>
              {r}
            </button>
          ))}
        </div>
        {bet.commence_time && !hasStarted(bet.commence_time) && <p className="text-xs text-primary">This event has not started. The server will reject grading a real future game.</p>}
        <F label="Public reason (required)">
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Final score 27-24, covered by 0.5" data-testid="input-grade-reason" />
        </F>
        {m.error && <p className="text-sm text-loss" data-testid="text-grade-error">{m.error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={m.pending} onClick={() => (reason.trim() ? m.run({ result: result as BetUpdate["result"], reason: reason.trim() }) : m.setError("A reason is required to grade."))} data-testid="button-confirm-grade">
            {m.pending ? "Saving..." : `Mark ${result}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({ bet, onClose }: { bet: Bet; onClose: () => void }) {
  const { data: creators } = useListCreators();
  const isParent = bet.is_parlay;
  const isLeg = !!bet.parent_bet_id;
  const [draft, setDraft] = useState<LegDraft>(betToDraft(bet));
  const [creatorId, setCreatorId] = useState(String(bet.creator_id));
  const [posted, setPosted] = useState(bet.posted_at.slice(0, 16));
  const [sourceUrl, setSourceUrl] = useState(bet.source_url ?? "");
  const [shot, setShot] = useState(bet.source_screenshot ?? "");
  const [notes, setNotes] = useState(bet.notes ?? "");
  const [reason, setReason] = useState("");
  const [unitsText, setUnitsText] = useState(String(bet.units ?? 1));
  const m = useBetMutation(bet, onClose, "Updated");
  const locked = bet.locked || hasStarted(bet.commence_time);

  const save = () => {
    const data: Record<string, unknown> = {};
    if (isParent) {
      if (draft.selection.trim() !== bet.selection) data.selection = draft.selection.trim();
    } else {
      const err = validateLeg(draft, undefined);
      if (err) return m.setError(err);
      Object.assign(data, diffLeg(bet, draft));
    }
    if (!isLeg) {
      if (Number(creatorId) !== bet.creator_id) data.creator_id = Number(creatorId);
      const p = new Date(`${posted}:00Z`).toISOString();
      if (new Date(p).getTime() !== new Date(bet.posted_at).getTime()) data.posted_at = p;
      if ((sourceUrl.trim() || null) !== (bet.source_url ?? null)) data.source_url = sourceUrl.trim() || null;
      if ((shot.trim() || null) !== (bet.source_screenshot ?? null)) {
        if (shot.trim() && !/^https:\/\//i.test(shot.trim())) return m.setError("Screenshot must be a public HTTPS image URL.");
        data.source_screenshot = shot.trim() || null;
      }
    }
    if (notes.trim() !== (bet.notes ?? "")) data.notes = notes.trim();
    if (!isLeg) {
      const u = Number(unitsText);
      if (!(u >= 0.1 && u <= 10) || Math.round(u * 10) !== u * 10) return m.setError("Units must be 0.1 to 10 with one decimal.");
      if (u !== (bet.units ?? 1)) {
        if (!reason.trim()) return m.setError("Changing units requires a public reason.");
        data.units = u;
      }
    }
    if (Object.keys(data).length === 0) return m.setError("Nothing changed.");
    if ((locked || "result" in data) && !reason.trim()) return m.setError("This pick has started or its result is changing, so a public reason is required.");
    if (reason.trim()) data.reason = reason.trim();
    m.run(data as BetUpdate);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="display">Edit #{bet.id}{isLeg && " (parlay leg)"}{isParent && " (parlay)"}</DialogTitle>
          <DialogDescription>
            {isParent ? "Parlay structure is fixed. Season, date, price and result derive from the legs; edit each leg separately." : "Only changed fields are sent, and every change is written to the public audit log."}
          </DialogDescription>
        </DialogHeader>
        {!isLeg && (
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Creator">
              <Sel testId="edit-creator" value={creatorId} onChange={setCreatorId} options={(creators ?? []).map((c) => ({ value: String(c.id), label: c.name }))} />
            </F>
            <F label="Posted at (UTC)">
              <Input type="datetime-local" className="num h-9" value={posted} onChange={(e) => setPosted(e.target.value)} data-testid="edit-posted-at" />
            </F>
            <F label="Source URL">
              <Input value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} data-testid="edit-source-url" />
            </F>
            <F label="Screenshot (HTTPS image URL)">
              <Input value={shot} onChange={(e) => setShot(e.target.value)} data-testid="edit-screenshot" />
            </F>
            <F label="Creator units (admin correction)" hint="Locked at posting. Any change needs a public reason and is logged.">
              <Input inputMode="decimal" className="num h-9" value={unitsText} onChange={(e) => setUnitsText(e.target.value.replace(/[^\d.]/g, "").slice(0, 4))} data-testid="edit-units" />
            </F>
          </div>
        )}
        {isParent ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="Label / selection" className="sm:col-span-3">
              <Input value={draft.selection} onChange={(e) => setDraft({ ...draft, selection: e.target.value })} data-testid="edit-selection" />
            </F>
          </div>
        ) : (
          <LegFields idx={99} value={draft} onChange={setDraft} priceMode={isManualPrice(bet) ? "manual" : "locked"} />
        )}
        <F label="Notes (public)">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="edit-notes" />
        </F>
        <F label={locked ? "Public reason (required: event started)" : "Public reason"}>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="edit-reason" />
        </F>
        {m.error && <p className="text-sm text-loss" data-testid="text-edit-error">{m.error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={m.pending} onClick={save} data-testid="button-save-edit">{m.pending ? "Saving..." : "Save changes"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ bet, onClose }: { bet: Bet; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const del = useDeleteBet();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const go = () => {
    if (!reason.trim()) return setError("A public reason is required to remove a pick.");
    del.mutate(
      { id: bet.id, data: { reason: reason.trim() } },
      {
        onSuccess: (r) => {
          invalidateAll(qc, bet.id);
          toast({ title: `Removed #${bet.id}`, description: r.message });
          onClose();
        },
        onError: (e) => setError(errMsg(e)),
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="display">Remove #{bet.id} from the record?</DialogTitle>
          <DialogDescription>It leaves the leaderboard and stats. The pick record stays public, marked removed, with your reason.</DialogDescription>
        </DialogHeader>
        <F label="Public reason (required)">
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Duplicate entry of #..." data-testid="input-delete-reason" />
        </F>
        {error && <p className="text-sm text-loss" data-testid="text-delete-error">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Keep it</Button>
          <Button variant="destructive" disabled={del.isPending} onClick={go} data-testid="button-confirm-delete">{del.isPending ? "Removing..." : "Remove pick"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LegsDialog({ bet, onClose }: { bet: Bet; onClose: () => void }) {
  const { data, isLoading, isError, error, refetch } = useGetBet(bet.id, { query: { queryKey: getGetBetQueryKey(bet.id), refetchInterval: 30_000 } });
  const [sub, setSub] = useState<Action>(null);
  return (
    <>
      <Dialog open={!sub} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="display">Parlay #{bet.id} legs</DialogTitle>
            <DialogDescription>Grade or edit each leg. The parlay result is derived by the server.</DialogDescription>
          </DialogHeader>
          {isLoading ? <RowsSkeleton rows={3} /> : isError || !data ? <ErrorState message={errMsg(error)} onRetry={() => refetch()} /> : (
            <div className="space-y-2">
              {data.legs.map((l, i) => (
                <div key={l.id} className="flex items-center gap-2 rounded-[5px] border p-3" data-testid={`row-leg-${l.id}`}>
                  <span className="num text-[10px] font-bold text-muted-foreground">L{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5"><LeagueBadge league={l.league} /><span className="truncate text-sm font-semibold">{selectionLine(l)}</span></div>
                    <div className="num truncate text-xs text-muted-foreground">{l.event_name ?? "game not matched"} · {odds(l.verified_odds)}</div>
                  </div>
                  <ResultTag result={l.result} />
                  <IconBtn label="Grade leg" onClick={() => setSub({ kind: "grade", bet: l })} testId={`button-grade-leg-${l.id}`}><Gavel className="h-3.5 w-3.5" /></IconBtn>
                  <IconBtn label="Edit leg" onClick={() => setSub({ kind: "edit", bet: l })} testId={`button-edit-leg-${l.id}`}><Pencil className="h-3.5 w-3.5" /></IconBtn>
                </div>
              ))}
              <div className="flex items-center justify-between border-t pt-3 text-sm">
                <span className="text-muted-foreground">Parlay</span>
                <span className="flex items-center gap-2"><ResultTag result={data.bet.result} /><PL value={data.bet.profit} /></span>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {sub?.kind === "grade" && <GradeDialog bet={sub.bet} onClose={() => setSub(null)} />}
      {sub?.kind === "edit" && <EditDialog bet={sub.bet} onClose={() => setSub(null)} />}
    </>
  );
}

function ImportedEditDialog({ bet, onClose }: { bet: Bet; onClose: () => void }) {
  const [result, setResult] = useState<string>(bet.result);
  const [notes, setNotes] = useState(bet.notes ?? "");
  const [reason, setReason] = useState("");
  const m = useBetMutation(bet, onClose, "Updated");
  const save = () => {
    const data: BetUpdate = {};
    if (result !== bet.result) data.result = result as BetUpdate["result"];
    if (notes.trim() !== (bet.notes ?? "")) data.notes = notes.trim();
    if (Object.keys(data).length === 0) return m.setError("Nothing changed.");
    if (!reason.trim()) return m.setError("A public reason is required.");
    m.run({ ...data, reason: reason.trim() });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="display">Edit imported #{bet.id}</DialogTitle>
          <DialogDescription>
            {selectionLine(bet)}{bet.week != null ? ` · week ${bet.week}` : ""}. {bet.verified_odds === null ? "This pick is awaiting line verification." : "Game and price come from verified line lookups."} Imported picks are protected: only result and notes can change here.
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-[5px] border border-dashed p-3 text-sm" data-testid="text-imported-reference">
          <span className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Original hand grade (read-only)</span>
          <div className="num mt-0.5 font-semibold uppercase">{bet.reference_result ?? "not supplied"}</div>
        </div>
        <F label="Result">
          <div className="grid grid-cols-5 gap-1.5">
            {(["pending", "win", "loss", "push", "void"] as const).map((r) => (
              <button key={r} type="button" onClick={() => setResult(r)} data-testid={`button-imported-result-${r}`} className={cn("num h-9 rounded-[4px] border text-xs font-bold uppercase transition-colors", result === r ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary")}>
                {r}
              </button>
            ))}
          </div>
        </F>
        <F label="Notes">
          <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="input-imported-notes" />
        </F>
        <F label="Public reason (required)">
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Graded from box score" data-testid="input-imported-reason" />
        </F>
        {m.error && <p className="text-sm text-loss" data-testid="text-imported-error">{m.error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={m.pending} onClick={save} data-testid="button-save-imported">{m.pending ? "Saving..." : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
