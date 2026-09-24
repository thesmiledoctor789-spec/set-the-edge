import { useState } from "react";
import type { RankingSetEntry } from "@workspace/api-client-react";
import { ChevronDown, Download, FileImage, ClipboardCopy, FileSpreadsheet, Loader2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePlayerHeadshotResolver } from "../player-headshots";
import {
  buildExportCsv, buildExportText, buildRankingExport, exportFileBase,
  type ExportLens, type ExportScope, type ExportSetInfo, type ExportView,
} from "./ranking-export";
import { renderRankingImages, type RenderDeps } from "./ranking-export-image";
import { copyText, downloadBlob } from "./export-delivery";

type Action = "png" | "text" | "csv";

export interface RankingsExportMenuProps {
  set: ExportSetInfo;
  canonicalEntries: RankingSetEntry[];
  currentEntries: RankingSetEntry[];
  tiers: { id: string; name: string }[] | null;
  posRanks: Record<string, string>;
  view: ExportView;
  compareMode: boolean;
  positionFilter: string;
  search: string;
  orderDirty: boolean;
  orderPending: boolean;
  orderConflict: boolean;
  renderDeps?: RenderDeps;
}

export function RankingsExportMenu(props: RankingsExportMenuProps) {
  const resolve = usePlayerHeadshotResolver();
  const [scope, setScope] = useState<ExportScope>("full");
  const [lens, setLens] = useState<ExportLens>("my");
  const [busy, setBusy] = useState<Action | null>(null);
  const [failure, setFailure] = useState<{ action: Action; message: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const blockedReason = props.orderConflict
    ? "Resolve the ranking conflict before exporting."
    : props.orderPending
      ? "Wait for your order to finish saving."
      : props.orderDirty
        ? "Save your changes before exporting."
        : null;
  const disabled = !!blockedReason || busy !== null || props.canonicalEntries.length === 0;
  const activeLens: ExportLens = props.compareMode ? lens : "my";

  const run = async (action: Action) => {
    if (blockedReason) return;
    setBusy(action); setFailure(null); setNotice(null);
    try {
      const exp = buildRankingExport({
        set: props.set, canonicalEntries: props.canonicalEntries, currentEntries: props.currentEntries,
        tiers: props.tiers, posRanks: props.posRanks, scope, lens: activeLens, view: props.view,
        compareMode: props.compareMode, positionFilter: props.positionFilter, search: props.search,
      });
      const base = exportFileBase(exp);
      if (action === "text") {
        await copyText(buildExportText(exp));
        setNotice(`Copied ${exp.rows.length} players as text.`);
      } else if (action === "csv") {
        downloadBlob(new Blob([`\uFEFF${buildExportCsv(exp)}`], { type: "text/csv;charset=utf-8" }), `${base}.csv`);
        setNotice(`Downloaded CSV with ${exp.rows.length} players.`);
      } else {
        const logoUrl = `${import.meta.env.BASE_URL ?? "/"}logo.svg`;
        const result = await renderRankingImages(exp, resolve, { logoUrl, ...props.renderDeps });
        result.blobs.forEach((blob, i) => downloadBlob(blob, result.blobs.length > 1 ? `${base}-part-${i + 1}.png` : `${base}.png`));
        const parts = result.blobs.length > 1 ? ` in ${result.blobs.length} parts` : "";
        const faces = result.missingHeadshots ? ` ${result.missingHeadshots} without headshots use initials.` : "";
        setNotice(`Downloaded ${exp.rows.length} players${parts}.${faces}`);
      }
    } catch (error) {
      setFailure({ action, message: (error as Error)?.message || "Export failed." });
    } finally {
      setBusy(null);
    }
  };

  const pngLabel = props.view === "tiers" ? "Tier List PNG" : "Rankings PNG";

  return (
    <div className="flex flex-col items-start gap-1.5">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={disabled} aria-busy={busy !== null}
            title={blockedReason ?? undefined} aria-describedby={blockedReason ? "export-blocked" : undefined}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
            {busy ? "Exporting…" : "Export"}
            <ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[min(18rem,calc(100vw-2rem))]">
          <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground">Players</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={scope} onValueChange={v => setScope(v as ExportScope)}>
            <DropdownMenuRadioItem value="full" onSelect={e => e.preventDefault()}>Full rankings</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="current" onSelect={e => e.preventDefault()}>Export current view</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          {props.compareMode && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground">Ranking</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={lens} onValueChange={v => setLens(v as ExportLens)}>
                <DropdownMenuRadioItem value="my" onSelect={e => e.preventDefault()}>My Rankings</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="market" onSelect={e => e.preventDefault()}>Market</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="comparison" onSelect={e => e.preventDefault()}>Comparison</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void run("png")}><FileImage className="mr-2 h-4 w-4" />{pngLabel}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void run("text")}><ClipboardCopy className="mr-2 h-4 w-4" />Copy as Text</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void run("csv")}><FileSpreadsheet className="mr-2 h-4 w-4" />Download CSV</DropdownMenuItem>
          <DropdownMenuSeparator />
          <p className="px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
            Exports your working rankings. Nothing is published or saved.
          </p>
        </DropdownMenuContent>
      </DropdownMenu>
      {blockedReason && <p id="export-blocked" className="text-[11px] text-muted-foreground">{blockedReason}</p>}
      <div aria-live="polite" className="text-[11px] text-muted-foreground">{notice}</div>
      {failure && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{failure.message}</span>
          <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={!!blockedReason || busy !== null} onClick={() => void run(failure.action)}>
            Retry
          </Button>
        </div>
      )}
    </div>
  );
}
