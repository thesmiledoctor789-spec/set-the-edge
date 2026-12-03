import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Download, ImageIcon, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { EmptyState, ErrorState, Segmented } from "@/components/bits";
import { errMsg } from "@/lib/format";
import {
  buildCaption, canvasBlob, ensureFonts, cardDims, fetchSocialCard, fetchSocialOptions, isTdPick, pageCount, renderCard,
  socialCardKey, socialOptionsKey, sortedBets, type CardType,
} from "@/lib/social-cards";

const selectCls = "num h-9 w-full rounded-[5px] border bg-card px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary";

export function SocialCards() {
  const { toast } = useToast();
  const opts = useQuery({ queryKey: socialOptionsKey, queryFn: fetchSocialOptions, refetchInterval: 60_000 });
  const [creatorId, setCreatorId] = useState<number | null>(null);
  const [seasonKey, setSeasonKey] = useState<string | null>(null); // "2026|regular"
  const [week, setWeek] = useState<number | null>(null);
  const [type, setType] = useState<CardType>("picks");
  const [page, setPage] = useState(0);
  const [fontsReady, setFontsReady] = useState(false);
  const [copyErr, setCopyErr] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => { void ensureFonts().then(() => setFontsReady(true)); }, []);

  const o = opts.data;
  // Initial defaults only — never silently swap a stale selection.
  useEffect(() => {
    if (!o) return;
    if (creatorId == null && o.creators.length) setCreatorId(o.creators[0].id);
    if (seasonKey == null && o.seasons.length) {
      const s = o.seasons[0];
      setSeasonKey(`${s.season}|${s.season_type}`);
      if (week == null && s.weeks.length) setWeek(s.weeks[s.weeks.length - 1]);
    }
  }, [o, creatorId, seasonKey, week]);

  const seasonObj = o?.seasons.find((s) => `${s.season}|${s.season_type}` === seasonKey) ?? null;
  const creatorOk = !!o?.creators.some((c) => c.id === creatorId);
  const weekOk = !!seasonObj && week != null && seasonObj.weeks.includes(week);
  const stale = !!o && ((creatorId != null && !creatorOk) || (seasonKey != null && !seasonObj) || (week != null && !!seasonObj && !weekOk));
  const ready = creatorOk && !!seasonObj && weekOk;

  const card = useQuery({
    queryKey: ready ? socialCardKey(creatorId!, seasonObj!.season, seasonObj!.season_type, week!) : ["admin", "social-cards", "idle"],
    queryFn: () => fetchSocialCard(creatorId!, seasonObj!.season, seasonObj!.season_type, week!),
    enabled: ready,
    refetchInterval: 30_000,
  });
  const d = card.data;
  const matches = !!d && ready && d.creator.id === creatorId && d.season === seasonObj!.season && d.season_type === seasonObj!.season_type && d.week === week;
  const usable = matches && !card.isError;
  const bets = useMemo(() => (d ? sortedBets(d.week_bets) : []), [d]);
  const pages = usable ? pageCount(type, bets) : 1;
  const dims = cardDims(type, bets);
  const safePage = Math.min(page, pages - 1);
  const canExport = usable && fontsReady && (type === "season" || bets.length > 0);

  useEffect(() => { setPage(0); setCopyErr(null); }, [creatorId, seasonKey, week, type]);

  useEffect(() => {
    if (!usable || !fontsReady || !canvasRef.current || !d) return;
    try { renderCard(canvasRef.current, type, d, safePage); } catch (e) { setCopyErr(errMsg(e)); }
  }, [usable, fontsReady, d, type, safePage]);

  const caption = usable && d ? buildCaption(type, d, safePage, pages) : "";
  const fileName = d ? `${d.creator.slug}-nfl-${d.season}-${d.season_type}-w${d.week}-${type}${pages > 1 ? `-p${safePage + 1}` : ""}.png` : "card.png";

  const download = async () => {
    if (!canvasRef.current) return;
    try {
      const blob = await canvasBlob(canvasRef.current);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast({ title: "Download failed", description: errMsg(e), variant: "destructive" }); }
  };

  const copyImage = () => {
    setCopyErr(null);
    const cv = canvasRef.current;
    if (!cv) return;
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      setCopyErr("This browser can't copy images to the clipboard. Use Download PNG instead.");
      return;
    }
    try {
      // Called synchronously in the click handler with a Promise<Blob> so Safari keeps the user gesture.
      const item = new ClipboardItem({ "image/png": canvasBlob(cv) });
      navigator.clipboard.write([item]).then(
        () => toast({ title: "Image copied", description: "Paste it straight into your post." }),
        (e) => setCopyErr(`Clipboard refused the image (${errMsg(e)}). Use Download PNG instead.`),
      );
    } catch (e) { setCopyErr(`Clipboard unavailable (${errMsg(e)}). Use Download PNG instead.`); }
  };

  const copyCaption = () => {
    if (!navigator.clipboard?.writeText) { setCopyErr("Clipboard text access is unavailable. Select the caption and copy it manually."); return; }
    navigator.clipboard.writeText(caption).then(
      () => toast({ title: "Caption copied" }),
      (e) => setCopyErr(`Could not copy caption (${errMsg(e)}). Select it and copy manually.`),
    );
  };

  if (opts.isLoading) return <div className="grid gap-6 lg:grid-cols-[320px_1fr]" data-testid="state-social-loading"><Skeleton className="h-80 w-full" /><Skeleton className="aspect-[4/5] w-full max-w-[540px]" /></div>;
  if (opts.isError || !o) return <ErrorState title="Social card options unavailable" message={errMsg(opts.error)} onRetry={() => opts.refetch()} />;
  if (!o.creators.length) return <EmptyState title="No creators yet" body="Add a creator in the Creators tab before generating cards." />;
  if (!o.seasons.length) return <EmptyState title="No NFL picks yet" body="Cards are built from NFL picks with a season and week. Log some first." />;

  const nonTd = bets.filter((b) => !isTdPick(b)).length;
  const typeLabel = type === "picks" ? "Picks" : type === "results" ? "Results" : "Season";

  return (
    <div className="grid gap-6 lg:grid-cols-[340px_1fr]" data-testid="panel-social-cards">
      <aside className="space-y-5 rounded-md border bg-card p-5 lg:sticky lg:top-4 lg:self-start">
        <div>
          <div className="num text-[11px] font-bold uppercase tracking-[0.25em] text-primary">Social cards</div>
          <p className="mt-1 text-sm text-muted-foreground" data-testid="text-social-dims">
            {type === "season" ? "1080 × 1350 PNG." : `1080 × ${dims.height} PNG · one column, every pick in post order. Height grows with the list (max 2400px); rows shrink past ~36 picks.`} Drawn from the ledger, same numbers as the creator page.
          </p>
        </div>
        <label className="block space-y-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Creator</span>
          <select aria-label="Creator" className={selectCls} value={creatorId ?? ""} onChange={(e) => setCreatorId(Number(e.target.value))} data-testid="select-social-creator">
            {!creatorOk && <option value="">Select a creator</option>}
            {o.creators.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Season</span>
            <select aria-label="NFL season and season type" className={selectCls} value={seasonKey ?? ""} onChange={(e) => { setSeasonKey(e.target.value); const s = o.seasons.find((x) => `${x.season}|${x.season_type}` === e.target.value); setWeek(s?.weeks.length ? s.weeks[s.weeks.length - 1] : null); }} data-testid="select-social-season">
              {!seasonObj && <option value="">Select</option>}
              {o.seasons.map((s) => <option key={`${s.season}|${s.season_type}`} value={`${s.season}|${s.season_type}`}>{s.season} {s.season_type === "regular" ? "Reg" : "Post"}</option>)}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Week</span>
            <select aria-label="Week" className={selectCls} value={week ?? ""} onChange={(e) => setWeek(Number(e.target.value))} disabled={!seasonObj} data-testid="select-social-week">
              {!weekOk && <option value="">Select</option>}
              {seasonObj?.weeks.map((w) => <option key={w} value={w}>Week {w}</option>)}
            </select>
          </label>
        </div>
        <div className="space-y-1.5">
          <span id="card-type-label" className="block text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Card type · <span className="text-foreground" data-testid="text-card-type">{typeLabel}</span></span>
          <div role="radiogroup" aria-labelledby="card-type-label">
            <Segmented testId="tab-card-type" value={type} onChange={setType} options={[{ value: "picks", label: "Picks" }, { value: "results", label: "Results" }, { value: "season", label: "Season" }]} />
          </div>
        </div>
        {stale && <p className="rounded-[5px] border border-loss/40 bg-loss/5 p-3 text-sm text-loss" role="alert" data-testid="text-social-stale">Your selection is no longer available (it was removed or changed). Pick again above.</p>}
        {usable && nonTd > 0 && <p className="rounded-[5px] border border-dashed border-primary/60 p-3 text-xs text-muted-foreground" data-testid="text-social-scope">This week includes {nonTd} non-TD NFL pick{nonTd === 1 ? "" : "s"}. They are shown with their market key in brackets.</p>}
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button size="sm" onClick={download} disabled={!canExport} data-testid="button-download-card"><Download className="mr-1 h-4 w-4" />Download PNG</Button>
          <Button size="sm" variant="outline" onClick={copyImage} disabled={!canExport} data-testid="button-copy-card"><ImageIcon className="mr-1 h-4 w-4" />Copy image</Button>
          <Button size="sm" variant="ghost" onClick={() => { void opts.refetch(); void card.refetch(); }} disabled={card.isFetching || opts.isFetching} aria-label="Refresh data" data-testid="button-refresh-card"><RefreshCw className={`h-4 w-4 ${card.isFetching ? "animate-spin" : ""}`} /></Button>
        </div>
        {copyErr && <p className="text-sm text-loss" role="alert" data-testid="text-copy-error">{copyErr}</p>}
        {usable && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="social-caption" className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Suggested caption</label>
              <span className={`num text-[11px] ${caption.length > 280 ? "text-loss" : "text-muted-foreground"}`} data-testid="text-caption-length">{caption.length}/280</span>
            </div>
            <textarea id="social-caption" readOnly value={caption} rows={6} className="num w-full resize-none rounded-[5px] border bg-muted/40 p-2 text-xs leading-relaxed" data-testid="text-caption" />
            <Button size="sm" variant="outline" onClick={copyCaption} data-testid="button-copy-caption"><Copy className="mr-1 h-4 w-4" />Copy caption</Button>
          </div>
        )}
      </aside>

      <section className="min-w-0 space-y-3">
        {!ready ? (
          <EmptyState title="Choose a creator, season and week" />
        ) : card.isError ? (
          <ErrorState title="Could not load card data" message={`${errMsg(card.error)} No card is shown so stale numbers can't be posted.`} onRetry={() => card.refetch()} />
        ) : card.isLoading || !d ? (
          <Skeleton className="aspect-[4/5] w-full max-w-[540px]" data-testid="state-card-loading" />
        ) : !matches ? (
          <Skeleton className="aspect-[4/5] w-full max-w-[540px]" />
        ) : type !== "season" && bets.length === 0 ? (
          <EmptyState title="No picks this week" body={`${d.creator.name} has no NFL picks logged for Week ${d.week}. Try the Season card or another week.`} />
        ) : (
          <>
            <div className="flex items-center justify-between max-w-[540px]">
              <span className="num text-[11px] uppercase tracking-widest text-muted-foreground">Live preview · {typeLabel}{card.isFetching ? " · refreshing" : ""}</span>
            </div>
            <canvas ref={canvasRef} role="img" aria-label={caption} style={{ aspectRatio: `${dims.width} / ${dims.height}` }} className="block h-auto w-full max-w-[540px] rounded-md border shadow-lg" data-testid="canvas-social-card" />
          </>
        )}
      </section>
    </div>
  );
}
