import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetRankingPublicationStatusQueryKey, getGetRankingSetQueryKey, getListRankingSetsQueryKey, type RankingPublicationSummary } from "@workspace/api-client-react";
import { AlertCircle, ArrowLeft, History, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  errorStatus, publicationsKeyFor, useRankingPublicationDetail, useRankingPublications, useRestoreRankingPublication,
} from "./ranking-history-api";

interface Props {
  setId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expectedRevision: number;
  /** True while the working order has unsaved/pending edits or a conflict. Restore is blocked so nothing is clobbered. */
  editsBlocked: boolean;
  onStaleRevision?: () => void;
}

const fmtDay = (v: string) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
const fmtTime = (v: string) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
};

export function RankingHistoryPanel({ setId, open, onOpenChange, expectedRevision, editsBlocked, onStaleRevision }: Props) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [restoredAt, setRestoredAt] = useState<string | null>(null);
  const list = useRankingPublications(setId, open);
  const detail = useRankingPublicationDetail(setId, open ? selected : null);
  const restore = useRestoreRankingPublication();

  const close = (value: boolean) => {
    onOpenChange(value);
    if (!value) { setSelected(null); setConfirming(false); restore.reset(); }
  };

  // Newest first; every publish is its own row even when several share a UTC day.
  const publications = [...(list.data?.publications ?? [])].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const groups = publications.reduce<{ day: string; items: RankingPublicationSummary[] }[]>((acc, p) => {
    const last = acc[acc.length - 1];
    if (last && last.day === p.publicationDate) last.items.push(p); else acc.push({ day: p.publicationDate, items: [p] });
    return acc;
  }, []);

  const doRestore = async () => {
    if (!selected || editsBlocked) return;
    try {
      const response = await restore.mutateAsync({ id: setId, snapshotId: selected, data: { expectedRevision } });
      // Restored working ranking is the new persisted state. History is retained server-side.
      queryClient.setQueryData(getGetRankingSetQueryKey(setId), response);
      void queryClient.invalidateQueries({ queryKey: getGetRankingPublicationStatusQueryKey(setId) });
      void queryClient.invalidateQueries({ queryKey: publicationsKeyFor(setId) });
      void queryClient.invalidateQueries({ queryKey: getListRankingSetsQueryKey() });
      setConfirming(false);
      setRestoredAt(detail.data?.publication.publishedAt ?? null);
      setSelected(null);
    } catch (error) {
      setConfirming(false);
      const code = errorStatus(error);
      if (code === 409 || code === 412) onStaleRevision?.();
    }
  };

  const restoreStatus = errorStatus(restore.error);
  const tiers = detail.data?.tiers ?? [];
  const tierName = (id: string | null) => (id ? tiers.find(t => t.id === id)?.name : null) ?? "Unassigned";

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-hidden p-0 flex flex-col">
        <DialogHeader className="border-b border-border/50 px-5 py-4">
          <DialogTitle className="flex items-center gap-2 font-display">
            {selected && (
              <Button variant="ghost" size="icon" className="h-7 w-7 -ml-1" aria-label="Back to publication list" onClick={() => { setSelected(null); setConfirming(false); }}>
                <ArrowLeft className="h-4 w-4" />
              </Button>
            )}
            <History className="h-4 w-4 text-primary" aria-hidden="true" />
            {selected ? "Published snapshot" : "Publication history"}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Every publish is kept, including several on the same UTC day. Restoring never deletes history.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {restoredAt && !selected && (
            <p role="status" className="mb-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
              Working ranking restored from the {fmtDay(restoredAt)} {fmtTime(restoredAt)} publish. Publish again to record it in history.
            </p>
          )}

          {!selected ? (
            list.isLoading ? (
              <div className="space-y-2" aria-label="Loading publications"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
            ) : list.isError ? (
              <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
                <AlertCircle className="h-4 w-4" /> Couldn't load publication history.
                <Button size="sm" variant="outline" className="h-7" onClick={() => void list.refetch()}>Retry</Button>
              </div>
            ) : publications.length === 0 ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                <History className="mx-auto mb-3 h-8 w-8 opacity-40" aria-hidden="true" />
                Nothing published yet. Use Publish Changes to record your first snapshot.
              </div>
            ) : (
              <ol className="space-y-4" aria-label="Publications">
                {groups.map(group => (
                  <li key={group.day}>
                    <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      {fmtDay(group.day)}{group.items.length > 1 && ` · ${group.items.length} publishes`}
                    </p>
                    <ul className="divide-y divide-border/40 rounded-md border border-border/50">
                      {group.items.map(p => (
                        <li key={p.snapshotId}>
                          <button type="button" onClick={() => { setSelected(p.snapshotId); restore.reset(); }}
                            className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:bg-muted/50">
                            <span className="font-semibold tabular-nums">{fmtTime(p.publishedAt)}</span>
                            <span className="text-xs text-muted-foreground tabular-nums">rev {p.sourceRevision} · {p.playerCount} players</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            )
          ) : detail.isLoading ? (
            <div className="space-y-2" aria-label="Loading snapshot"><Skeleton className="h-6 w-48" /><Skeleton className="h-64" /></div>
          ) : detail.isError || !detail.data ? (
            <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
              <AlertCircle className="h-4 w-4" /> Couldn't load this snapshot.
              <Button size="sm" variant="outline" className="h-7" onClick={() => void detail.refetch()}>Retry</Button>
            </div>
          ) : (
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm">
                  <span className="font-semibold">{fmtDay(detail.data.publication.publishedAt)} · {fmtTime(detail.data.publication.publishedAt)}</span>
                  <span className="ml-2 text-xs text-muted-foreground">rev {detail.data.publication.sourceRevision} · {detail.data.entries.length} players</span>
                </p>
                <Button size="sm" className="h-8" disabled={editsBlocked || restore.isPending} onClick={() => setConfirming(true)}>
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />Restore this version
                </Button>
              </div>
              {editsBlocked && (
                <p className="mb-3 text-xs text-amber-400">Finish saving or reload your working ranking before restoring. Unsaved edits are never overwritten.</p>
              )}
              {confirming && (
                <div role="alertdialog" aria-label="Confirm restore" className="mb-3 rounded-md border border-amber-400/40 bg-amber-400/10 p-3">
                  <p className="text-sm font-semibold">Replace your working ranking?</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Your current order, tiers and notes will be replaced by this snapshot. Players added since then are kept at the bottom, unassigned.
                    All historical publishes stay in history.
                  </p>
                  <div className="mt-2 flex justify-end gap-2">
                    <Button size="sm" variant="ghost" className="h-7" onClick={() => setConfirming(false)}>Cancel</Button>
                    <Button size="sm" className="h-7" disabled={restore.isPending} onClick={() => void doRestore()}>
                      {restore.isPending ? "Restoring…" : "Restore"}
                    </Button>
                  </div>
                </div>
              )}
              {restore.isError && (
                <p role="alert" className="mb-3 text-xs text-destructive">
                  {restoreStatus === 409 || restoreStatus === 412
                    ? "Your ranking changed since this view loaded. The latest saved version is loading; try again."
                    : "Restore failed. Your working ranking is unchanged."}
                </p>
              )}
              <ol className="divide-y divide-border/40 rounded-md border border-border/50 text-sm" aria-label="Snapshot players">
                {detail.data.entries.map((e, i) => {
                  const prev = detail.data!.entries[i - 1];
                  const newTier = tiers.length > 0 && (i === 0 || (prev.tierId ?? null) !== (e.tierId ?? null));
                  return (
                    <li key={e.canonicalPlayerId}>
                      {newTier && <div className="bg-muted/40 px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{tierName(e.tierId)}</div>}
                      <div className="flex items-center gap-3 px-3 py-1">
                        <span className="w-7 text-right font-display font-bold tabular-nums text-muted-foreground">{e.rank}</span>
                        <span className="flex-1 truncate font-medium">{e.playerName}</span>
                        <span className="text-[11px] text-muted-foreground">{e.position ?? "—"} · {e.team ?? "—"}</span>
                      </div>
                      {e.note && <p className="px-3 pb-1 pl-[3.25rem] text-[11px] italic text-muted-foreground">{e.note}</p>}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
