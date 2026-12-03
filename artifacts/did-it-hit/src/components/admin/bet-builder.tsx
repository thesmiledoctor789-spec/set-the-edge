import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useCreateBet, useGetConfig, useListCreators, type BetDetail, type BetInput } from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { Segmented } from "@/components/bits";
import { F, LegFields, Sel } from "@/components/admin/leg-fields";
import { draftToLeg, emptyLeg, invalidateAll, validateLeg, type LegDraft } from "@/lib/admin";
import { errMsg, nowUtcInput, odds, utcInputToIso } from "@/lib/format";

export function BetBuilder() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: config } = useGetConfig();
  const { data: creators } = useListCreators();
  const create = useCreateBet();

  const [mode, setMode] = useState<"single" | "parlay">("single");
  const [creatorId, setCreatorId] = useState("");
  const [postedAt, setPostedAt] = useState(nowUtcInput());
  const [sourceUrl, setSourceUrl] = useState("");
  const [shot, setShot] = useState("");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const [legs, setLegs] = useState<LegDraft[]>([emptyLeg()]);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<BetDetail | null>(null);

  const switchMode = (m: "single" | "parlay") => {
    setMode(m);
    setLegs((l) => (m === "parlay" ? (l.length < 2 ? [...l, emptyLeg()] : l) : [l[0]]));
  };
  const needsReason = legs.some((l) => l.result !== "pending");

  const resetPicks = () => {
    setLegs(mode === "parlay" ? [emptyLeg(), emptyLeg()] : [emptyLeg()]);
    setNotes("");
    setReason("");
    setError(null);
  };

  const submit = () => {
    setError(null);
    if (!creatorId) return setError("Choose a creator.");
    const posted = utcInputToIso(postedAt);
    if (!posted) return setError("Posted time (UTC) is required.");
    if (mode === "parlay" && (legs.length < 2 || legs.length > 20)) return setError("A parlay needs 2 to 20 legs.");
    for (let i = 0; i < legs.length; i++) {
      const e = validateLeg(legs[i], config);
      if (e) return setError(mode === "parlay" ? `Leg ${i + 1}: ${e}` : e);
    }
    if (shot.trim() && !/^https:\/\//i.test(shot.trim())) return setError("Screenshot must be a public HTTPS image URL.");
    if (sourceUrl.trim() && !/^https?:\/\//i.test(sourceUrl.trim())) return setError("Source must be a full URL.");
    if (needsReason && !reason.trim()) return setError("A reason is required when recording a pick with a result already set.");

    const common = {
      creator_id: Number(creatorId),
      posted_at: posted,
      source_url: sourceUrl.trim() || null,
      source_screenshot: shot.trim() || null,
      notes: notes.trim() || undefined,
      reason: reason.trim() || undefined,
    };
    let data: BetInput;
    if (mode === "single") {
      data = { ...draftToLeg(legs[0]), ...common };
    } else {
      const ls = legs.map(draftToLeg);
      data = {
        ...ls[0],
        bet_type: "parlay",
        ...common,
        legs: ls,
      };
    }
    create.mutate(
      { data },
      {
        onSuccess: (d) => {
          setLast(d);
          invalidateAll(qc, d.bet.id);
          toast({ title: `Pick #${d.bet.id} recorded`, description: `${d.bet.creator_name} · ${d.bet.selection}` });
        },
        onError: (e) => setError(errMsg(e)),
      },
    );
  };

  const anotherFromPost = () => {
    setLast(null);
    resetPicks();
  };


  if (last) {
    return (
      <div className="rise rounded-md border bg-card p-6 text-center" data-testid="panel-created">
        <div className="num text-[11px] font-bold uppercase tracking-[0.25em] text-primary">Recorded</div>
        <div className="display mt-1 text-2xl font-extrabold">Pick #{last.bet.id}</div>
        <p className="mt-1 text-sm text-muted-foreground">
          {last.bet.creator_name} · {last.bet.is_parlay ? `${last.legs.length}-leg parlay` : last.bet.selection} · {last.bet.verified_odds == null ? "price lookup queued" : `at ${odds(last.bet.verified_odds)}`}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button onClick={anotherFromPost} data-testid="button-add-another">
            <Plus className="mr-1 h-4 w-4" /> Another pick from the same post
          </Button>
          <Button variant="outline" onClick={() => { setLast(null); resetPicks(); setCreatorId(""); setPostedAt(nowUtcInput()); setSourceUrl(""); setShot(""); }} data-testid="button-new-post">
            New post
          </Button>
          <Link href={`/bets/${last.bet.id}`} className="inline-flex h-9 items-center rounded-md px-3 text-sm font-semibold text-primary hover:underline" data-testid="link-view-receipt">
            View pick record
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented testId="builder-mode" value={mode} onChange={switchMode} options={[{ value: "single", label: "Single" }, { value: "parlay", label: "Parlay" }]} />
        <span className="text-[11px] text-muted-foreground">No price needed. The game is matched automatically and the historical price is looked up in the background; status moves through matching, verified, flagged or awaiting approval.</span>
      </div>

      <section className="rounded-md border bg-card p-4 sm:p-5">
        <div className="num mb-4 text-[11px] font-bold uppercase tracking-[0.2em] text-primary">1 · The post</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Creator">
            <Sel
              testId="select-creator"
              value={creatorId}
              onChange={setCreatorId}
              options={(creators ?? []).filter((c) => c.active !== false).map((c) => ({ value: String(c.id), label: `${c.name}${c.is_demo ? " (demo)" : ""}` }))}
            />
          </F>
          <F label="Posted at (UTC)" hint="When the creator published it, in UTC.">
            <Input type="datetime-local" className="num h-9" value={postedAt} onChange={(e) => setPostedAt(e.target.value)} data-testid="input-posted-at" />
          </F>
          <F label="Source URL">
            <Input value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://..." data-testid="input-source-url" />
          </F>
          <F label="Screenshot URL" hint="Optional public HTTPS image link. Uploads are not supported yet.">
            <Input value={shot} onChange={(e) => setShot(e.target.value)} placeholder="https://...png" data-testid="input-screenshot" />
          </F>
        </div>
      </section>

      {legs.map((leg, i) => (
        <section key={i} className="rise rounded-md border bg-card p-4 sm:p-5" data-testid={`section-leg-${i}`}>
          <div className="mb-4 flex items-center justify-between">
            <div className="num text-[11px] font-bold uppercase tracking-[0.2em] text-primary">{mode === "parlay" ? `2 · Leg ${i + 1}` : "2 · The pick"}</div>
            {mode === "parlay" && legs.length > 2 && (
              <button onClick={() => setLegs(legs.filter((_, j) => j !== i))} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-loss" data-testid={`button-remove-leg-${i}`}>
                <Trash2 className="h-3.5 w-3.5" /> Remove
              </button>
            )}
          </div>
          <LegFields idx={i} value={leg} onChange={(d) => setLegs(legs.map((l, j) => (j === i ? d : l)))} priceMode="hidden" />
        </section>
      ))}

      {mode === "parlay" && (
        <section className="rounded-md border border-dashed bg-card p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button variant="outline" size="sm" disabled={legs.length >= 20} onClick={() => setLegs([...legs, emptyLeg()])} data-testid="button-add-leg">
              <Plus className="mr-1 h-4 w-4" /> Add leg ({legs.length}/20)
            </Button>
            <div className="text-[11px] text-muted-foreground">Leg prices are looked up after saving; the combined price follows.</div>
          </div>
          <p className="mt-3 text-[11px] text-muted-foreground">The server derives the parlay's season, date, price and result from its legs once lookups finish. Legs cannot be added or removed after saving.</p>
        </section>
      )}

      <section className="grid gap-3 rounded-md border bg-card p-4 sm:grid-cols-2 sm:p-5">
        <F label="Notes (public)">
          <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="input-notes" />
        </F>
        <F label={needsReason ? "Reason (required, public)" : "Reason (public, optional)"} hint={needsReason ? "A result is already set, so explain why it is being recorded graded." : undefined}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-reason" />
        </F>
      </section>

      {error && <div className="rounded-md border border-loss/40 bg-loss/10 px-4 py-3 text-sm text-loss" data-testid="text-builder-error">{error}</div>}
      <div className="sticky bottom-20 z-10 flex justify-end md:bottom-4">
        <Button size="lg" onClick={submit} disabled={create.isPending} className="shadow-lg" data-testid="button-submit-bet">
          {create.isPending ? "Recording..." : mode === "parlay" ? `Record ${legs.length}-leg parlay` : "Record pick"}
        </Button>
      </div>
    </div>
  );
}
