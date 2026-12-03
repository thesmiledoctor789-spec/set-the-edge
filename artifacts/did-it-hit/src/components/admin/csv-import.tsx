import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, FileUp, History, Pencil, RotateCw, Undo2, X } from "lucide-react";
import {
  getListImportBatchesQueryKey,
  useCommitCsvImport,
  useListImportBatches,
  usePreviewCsvImport,
  type CsvRow,
  type ImportBatch,
  type ImportPreview,
  type ImportPreviewRow,
} from "@workspace/dih-api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, ErrorState, RowsSkeleton, Segmented } from "@/components/bits";
import { useToast } from "@/hooks/use-toast";
import { invalidateAll } from "@/lib/admin";
import { errMsg, fmtDate } from "@/lib/format";
import { usePrefs } from "@/components/prefs";
import { cn } from "@/lib/utils";

const COLUMNS: (keyof CsvRow)[] = ["creator", "league", "season", "season_type", "week", "posted_at", "player", "bet_type", "market_key", "side", "reference_result"];
const MAX_BYTES = 200_000;

function q(v: string) {
  return /[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
function toCsv(rows: CsvRow[]) {
  return [COLUMNS.join(","), ...rows.map((r) => COLUMNS.map((c) => q(r[c] ?? "")).join(","))].join("\n") + "\n";
}

type StatusFilter = "all" | "ready" | "invalid" | "duplicate" | "skipped";

const STATUS_TONE: Record<string, string> = {
  ready: "border-win/50 text-win",
  invalid: "border-loss bg-loss/10 text-loss",
  duplicate: "border-dashed border-muted-foreground/50 text-muted-foreground",
  skipped: "border-dashed border-muted-foreground/50 text-muted-foreground line-through",
};

export function CsvImport() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const preview = usePreviewCsvImport();
  const commit = useCommitCsvImport();

  const [fileName, setFileName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [result, setResult] = useState<ImportPreview | null>(null);
  const [edits, setEdits] = useState<Record<number, CsvRow>>({});
  const [skips, setSkips] = useState<Set<number>>(new Set());
  const [previewedSig, setPreviewedSig] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [editing, setEditing] = useState<ImportPreviewRow | null>(null);
  const [committed, setCommitted] = useState<ImportBatch | null>(null);

  const skipList = useMemo(() => [...skips].sort((a, b) => a - b), [skips]);
  // Current CSV text: original if untouched, else rebuilt from previewed rows + edits.
  const currentText = useMemo(() => {
    if (!result || Object.keys(edits).length === 0) return csvText;
    return toCsv(result.rows.map((r) => edits[r.row_number] ?? r.values));
  }, [csvText, result, edits]);
  const sig = JSON.stringify([currentText, skipList]);
  const stale = !!result && previewedSig !== sig;

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setLoadError(null);
    setCommitted(null);
    if (!/\.csv$/i.test(f.name)) return setLoadError("Choose a .csv file.");
    if (f.size > MAX_BYTES) return setLoadError(`File is ${(f.size / 1000).toFixed(1)} KB; the limit is ${MAX_BYTES / 1000} KB.`);
    const text = await f.text();
    setFileName(f.name);
    setCsvText(text);
    setEdits({});
    setSkips(new Set());
    setResult(null);
    setPreviewedSig(null);
    run(f.name, text, []);
  };

  const run = (name: string, text: string, skip: number[]) => {
    setLoadError(null);
    preview.mutate(
      { data: { file_name: name, csv_text: text, skip_rows: skip.length ? skip : undefined } },
      {
        onSuccess: (p) => {
          setResult(p);
          setCsvText(text);
          setEdits({});
          setPreviewedSig(JSON.stringify([text, skip]));
        },
        onError: (err) => setLoadError(errMsg(err)),
      },
    );
  };

  const doCommit = () => {
    if (!result || stale) return;
    commit.mutate(
      { data: { file_name: fileName, csv_text: currentText, skip_rows: skipList.length ? skipList : undefined } },
      {
        onSuccess: (b) => {
          setCommitted(b);
          setResult(null);
          setCsvText("");
          setFileName("");
          setSkips(new Set());
          setEdits({});
          setPreviewedSig(null);
          invalidateAll(qc);
          qc.invalidateQueries({ queryKey: getListImportBatchesQueryKey() });
          toast({ title: `Imported ${b.rows_imported} picks`, description: `${b.rows_skipped} skipped from ${b.file_name}` });
        },
        onError: (err) => setLoadError(errMsg(err)),
      },
    );
  };

  const toggleSkip = (n: number) =>
    setSkips((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });

  const rows = useMemo(() => {
    if (!result) return [];
    return result.rows.filter((r) => filter === "all" || r.status === filter);
  }, [result, filter]);

  const blocking = result ? result.rows.filter((r) => r.status === "invalid" && !skips.has(r.row_number)).length : 0;
  const canCommit = !!result && !stale && blocking === 0 && result.ready > 0 && !commit.isPending && !preview.isPending;
  const commitHint = !result ? "" : stale ? "You changed rows since the last preview. Re-preview before importing." : blocking ? `${blocking} invalid row${blocking === 1 ? "" : "s"} must be fixed or skipped.` : result.ready === 0 ? "No ready rows to import." : `${result.ready} rows will be imported. Duplicates and skipped rows are left out.`;

  return (
    <div className="space-y-6" data-testid="panel-import">
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="overflow-hidden rounded-md border bg-card">
          <div className="flex items-center justify-between bg-primary px-5 py-2.5 text-primary-foreground">
            <span className="num text-[11px] font-bold uppercase tracking-[0.25em]">CSV intake · NFL anytime TD</span>
            <span className="num text-[11px] font-bold uppercase tracking-[0.2em]">Step {result ? (stale ? "2 of 3" : "3 of 3") : "1 of 3"}</span>
          </div>
          <div className="perf bg-primary" />
          <div className="space-y-4 p-5">
            <p className="text-sm text-muted-foreground">
              Upload a creator's posted list. The file is read in your browser and sent for a dry-run preview; nothing is stored until you confirm. Imported picks arrive <span className="font-semibold text-primary">awaiting line verification</span> with no game, price or profit.
            </p>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={onFile} data-testid="input-csv-file" />
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => fileRef.current?.click()} disabled={preview.isPending || commit.isPending} data-testid="button-choose-csv">
                <FileUp className="mr-1.5 h-4 w-4" /> {fileName ? "Choose another file" : "Choose CSV"}
              </Button>
              {fileName && <span className="num truncate text-sm" data-testid="text-file-name">{fileName}</span>}
              {result && (
                <Button variant="ghost" size="sm" disabled={preview.isPending || commit.isPending} onClick={() => { setResult(null); setCsvText(""); setFileName(""); setEdits({}); setSkips(new Set()); setPreviewedSig(null); }} data-testid="button-clear-import">
                  <X className="mr-1 h-3.5 w-3.5" /> Discard
                </Button>
              )}
            </div>
            <div className="num rounded-[5px] border border-dashed bg-background/60 p-3 text-[11px] leading-relaxed text-muted-foreground">
              {COLUMNS.join(", ")}
              <div className="mt-2 border-t border-dashed pt-2">
                Also accepted: <span className="text-foreground">units</span> (blank = 1), <span className="text-foreground">book</span>, <span className="text-foreground">odds_taken</span> (American), <span className="text-foreground">game</span> ("BUF @ KC"), <span className="text-foreground">market</span> (alias of market_key), <span className="text-foreground">line</span>, <span className="text-foreground">result</span> (win/loss/push/void, alias of reference_result). Player blank for game lines. Seasons before 2026 need the creator's 2024 backfill exception.
              </div>
            </div>
            {loadError && <p className="flex items-start gap-2 text-sm text-loss" data-testid="text-import-error"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{loadError}</p>}
          </div>
        </div>
        <ImportHistory highlight={committed?.id} />
      </div>

      {committed && (
        <div className="rise flex items-start gap-3 rounded-md border border-win/50 bg-win/5 p-4 text-sm" data-testid="banner-import-done">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-win" />
          <div>
            <div className="font-semibold">Batch #{committed.id} recorded</div>
            <p className="num text-muted-foreground">{committed.rows_imported} imported · {committed.rows_skipped} skipped · {committed.rows_total} rows in {committed.file_name}</p>
          </div>
        </div>
      )}

      {preview.isPending && !result && <RowsSkeleton rows={5} />}

      {result && (
        <div className="rise space-y-4">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-5">
            {([["Rows", result.total, ""], ["Ready", result.ready, "text-win"], ["Invalid", result.invalid, result.invalid ? "text-loss" : ""], ["Duplicates", result.duplicates, "text-muted-foreground"], ["Skipped", result.skipped, "text-muted-foreground"]] as const).map(([l, v, c]) => (
              <div key={l} className="bg-card p-3">
                <div className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">{l}</div>
                <div className={cn("num text-2xl font-extrabold", c)} data-testid={`text-import-${l.toLowerCase()}`}>{v}</div>
              </div>
            ))}
          </div>

          {result.weeks.length > 0 && (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full min-w-[480px] text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
                    <th className="px-4 py-2 text-left font-semibold">Week</th>
                    <th className="px-3 py-2 text-right font-semibold">Rows</th>
                    <th className="px-3 py-2 text-right font-semibold">Ready</th>
                    <th className="px-3 py-2 text-right font-semibold">Invalid</th>
                    <th className="px-3 py-2 text-right font-semibold">Dupes</th>
                    <th className="px-4 py-2 text-right font-semibold">Skipped</th>
                  </tr>
                </thead>
                <tbody>
                  {result.weeks.map((w) => (
                    <tr key={w.week} className="border-b last:border-b-0" data-testid={`row-week-${w.week}`}>
                      <td className="num px-4 py-2 font-semibold">Wk {w.week || "?"}</td>
                      <td className="num px-3 py-2 text-right">{w.total}</td>
                      <td className="num px-3 py-2 text-right text-win">{w.ready}</td>
                      <td className={cn("num px-3 py-2 text-right", w.invalid && "font-bold text-loss")}>{w.invalid}</td>
                      <td className="num px-3 py-2 text-right text-muted-foreground">{w.duplicates}</td>
                      <td className="num px-4 py-2 text-right text-muted-foreground">{w.skipped}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="overflow-x-auto">
              <Segmented testId="filter-import" value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "invalid", label: `Invalid ${result.invalid}` }, { value: "ready", label: "Ready" }, { value: "duplicate", label: "Dupes" }, { value: "skipped", label: "Skipped" }]} />
            </div>
            <span className="num text-xs text-muted-foreground">{Object.keys(edits).length} edited · {skips.size} marked skip</span>
          </div>

          {rows.length === 0 ? (
            <EmptyState title="No rows with this status" />
          ) : (
            <div className="max-h-[60dvh] overflow-auto rounded-md border bg-card">
              {rows.map((r) => {
                const v = edits[r.row_number] ?? r.values;
                const edited = !!edits[r.row_number];
                const skipped = skips.has(r.row_number);
                return (
                  <div key={r.row_number} className={cn("grid grid-cols-[3rem_minmax(0,1fr)_auto] items-start gap-3 border-b px-3 py-2.5 last:border-b-0", r.status === "invalid" && !skipped && "bg-loss/5")} data-testid={`row-import-${r.row_number}`}>
                    <span className="num pt-0.5 text-xs text-muted-foreground">#{r.row_number}</span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={cn("num inline-flex h-5 items-center rounded-[3px] border px-1.5 text-[10px] font-bold uppercase tracking-wider", STATUS_TONE[r.status])}>{r.status}</span>
                        {edited && <span className="num text-[10px] font-bold uppercase tracking-wider text-primary">edited</span>}
                        {skipped && r.status !== "skipped" && <span className="num text-[10px] font-bold uppercase tracking-wider text-muted-foreground">skip on next preview</span>}
                        <span className="truncate text-sm font-semibold">{v.player || "(no player)"}</span>
                        <span className="num text-xs text-muted-foreground">{v.side} · wk {v.week} · {v.creator}</span>
                      </div>
                      <div className="num mt-0.5 truncate text-[11px] text-muted-foreground">{v.posted_at}{r.posted_at_utc ? ` (UTC ${r.posted_at_utc.slice(0, 16).replace("T", " ")})` : ""} · {v.market_key} · ref {v.reference_result || "none"}</div>
                      {r.errors.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-xs text-loss" data-testid={`text-row-errors-${r.row_number}`}>
                          {r.errors.map((e, i) => <li key={i}>{e}</li>)}
                        </ul>
                      )}
                    </div>
                    <div className="flex gap-1">
                        <button disabled={preview.isPending || commit.isPending} onClick={() => setEditing(r)} title="Edit row" aria-label="Edit row" data-testid={`button-edit-row-${r.row_number}`} className="grid h-8 w-8 place-items-center rounded-[4px] border hover:border-primary hover:text-primary disabled:opacity-50">
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button disabled={preview.isPending || commit.isPending} onClick={() => toggleSkip(r.row_number)} title={skipped ? "Include row" : "Skip row"} data-testid={`button-skip-row-${r.row_number}`} className={cn("h-8 rounded-[4px] border px-2 text-[11px] font-bold uppercase disabled:opacity-50", skipped ? "border-primary text-primary" : "hover:border-loss hover:text-loss")}>
                          {skipped ? <Undo2 className="h-3.5 w-3.5" /> : "Skip"}
                        </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className={cn("sticky bottom-3 flex flex-col gap-3 rounded-md border bg-card p-4 shadow-[0_12px_40px_-20px_hsl(var(--primary)/0.5)] sm:flex-row sm:items-center sm:justify-between", stale && "border-primary")} data-testid="bar-import-commit">
            <p className={cn("text-sm", stale || blocking ? "text-primary" : "text-muted-foreground")} data-testid="text-commit-hint">{commitHint}</p>
            <div className="flex gap-2">
              <Button variant="outline" disabled={!stale || preview.isPending || commit.isPending} onClick={() => run(fileName, currentText, skipList)} data-testid="button-repreview">
                <RotateCw className={cn("mr-1.5 h-4 w-4", preview.isPending && "animate-spin")} /> {preview.isPending ? "Checking..." : "Re-preview"}
              </Button>
              <Button disabled={!canCommit} onClick={doCommit} data-testid="button-commit-import">
                {commit.isPending ? "Importing..." : `Import ${stale ? "" : result.ready + " "}picks`}
              </Button>
            </div>
          </div>
        </div>
      )}

      {editing && (
        <RowEditor
          row={editing}
          values={edits[editing.row_number] ?? editing.values}
          onClose={() => setEditing(null)}
          onSave={(v) => { setEdits((e) => ({ ...e, [editing.row_number]: v })); setEditing(null); }}
          onRevert={edits[editing.row_number] ? () => { setEdits((e) => { const n = { ...e }; delete n[editing.row_number]; return n; }); setEditing(null); } : undefined}
        />
      )}
    </div>
  );
}

function RowEditor({ row, values, onClose, onSave, onRevert }: { row: ImportPreviewRow; values: CsvRow; onClose: () => void; onSave: (v: CsvRow) => void; onRevert?: () => void }) {
  const [v, setV] = useState<CsvRow>({ ...values });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="display">Row #{row.row_number}</DialogTitle>
          <DialogDescription>Corrections apply to this upload only. Re-preview to validate them.</DialogDescription>
        </DialogHeader>
        {row.errors.length > 0 && (
          <ul className="space-y-0.5 rounded-[5px] border border-loss/40 bg-loss/5 p-3 text-xs text-loss">
            {row.errors.map((e, i) => <li key={i}>{e}</li>)}
          </ul>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {COLUMNS.map((c) => (
            <label key={c} className="space-y-1">
              <span className="num text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{c}</span>
              <Input className="num h-9" value={v[c] ?? ""} onChange={(e) => setV((x) => ({ ...x, [c]: e.target.value }))} data-testid={`input-row-${c}`} />
            </label>
          ))}
        </div>
        <DialogFooter className="gap-2">
          {onRevert && <Button variant="ghost" onClick={onRevert} data-testid="button-revert-row">Revert to file</Button>}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => onSave(v)} data-testid="button-save-row">Apply correction</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportHistory({ highlight }: { highlight?: number }) {
  const { timezone } = usePrefs();
  const { data, isLoading, isError, error, refetch } = useListImportBatches();
  return (
    <div className="rounded-md border bg-card p-5" data-testid="panel-import-history">
      <h3 className="display flex items-center gap-2 text-lg font-bold"><History className="h-4 w-4 text-primary" /> Import history</h3>
      <div className="mt-3">
        {isLoading ? <RowsSkeleton rows={3} /> : isError ? <ErrorState message={errMsg(error)} onRetry={() => refetch()} /> : !data?.length ? (
          <p className="rounded-[5px] border border-dashed p-4 text-sm text-muted-foreground">No batches yet. Each confirmed upload is logged here with who imported it.</p>
        ) : (
          <ol className="max-h-80 space-y-2 overflow-auto">
            {data.map((b) => (
              <li key={b.id} className={cn("rounded-[5px] border p-2.5 text-sm", b.id === highlight && "border-win bg-win/5")} data-testid={`row-batch-${b.id}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="num truncate font-semibold">#{b.id} · {b.file_name}</span>
                  <span className="num shrink-0 text-xs text-win">+{b.rows_imported}</span>
                </div>
                <div className="num text-[11px] text-muted-foreground">{b.rows_total} rows · {b.rows_skipped} skipped · {b.imported_by} · {fmtDate(b.imported_at, timezone)}</div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
