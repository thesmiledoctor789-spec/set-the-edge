import React, { useRef, useState } from "react";
import type { RankingSetEntry } from "@workspace/api-client-react";
import { ArrowUp, ArrowDown, Plus, Pencil, Trash2, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PlayerRow } from "./PlayerRow";
import type { ComparisonBasis } from "./ranking-presentation";
import type { useRankingOrder } from "./use-ranking-order";

interface Props {
  order: ReturnType<typeof useRankingOrder>;
  displayEntries: RankingSetEntry[];
  compareMode: boolean;
  comparisonBasis?: ComparisonBasis;
  posRanks: Record<string, string>;
  onOpenPlayer?: (id: string) => void;
}

function getTierColorClass(index: number, isUnassigned: boolean) {
  if (isUnassigned) return "bg-muted/10 text-muted-foreground";
  const colors = [
    "bg-red-500/15 text-red-600 dark:text-red-400",
    "bg-orange-500/15 text-orange-600 dark:text-orange-400",
    "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400",
    "bg-green-500/15 text-green-600 dark:text-green-400",
    "bg-blue-500/15 text-blue-600 dark:text-blue-400",
    "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
    "bg-purple-500/15 text-purple-600 dark:text-purple-400",
    "bg-pink-500/15 text-pink-600 dark:text-pink-400"
  ];
  return colors[index % colors.length];
}

export function TierBoard({ order, displayEntries, compareMode, comparisonBasis, posRanks, onOpenPlayer }: Props) {
  type DraggedItem = { type: "player" | "tier", id: string };
  const dragRef = useRef<DraggedItem | null>(null);
  const [dragged, setDragged] = useState<DraggedItem | null>(null);
  const [dropTarget, setDropTarget] = useState<{ type: "player" | "tier", id: string | null, after: boolean } | null>(null);
  const dragMime = "application/x-draftiqu-ranking";

  const startDrag = (event: React.DragEvent, item: DraggedItem) => {
    event.stopPropagation();
    dragRef.current = item;
    setDragged(item);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(dragMime, `${item.type}:${item.id}`);
    // Firefox requires text/plain and this also provides a useful fallback when
    // a browser strips custom MIME data during a long, scrolling drag.
    event.dataTransfer.setData("text/plain", `${item.type}:${item.id}`);
  };
  const readDrag = (event: React.DragEvent): DraggedItem | null => {
    if (typeof event.dataTransfer?.getData === "function") {
      for (const mime of [dragMime, "text/plain"]) {
        try {
          const value = event.dataTransfer.getData(mime);
          const match = /^(player|tier):(.+)$/.exec(value);
          if (match) return { type: match[1] as DraggedItem["type"], id: match[2] };
        } catch {
          // Some engines only expose drag data during dragstart/drop; the
          // synchronous ref below remains authoritative during dragover.
        }
      }
    }
    return dragRef.current ?? dragged;
  };
  const clearDrag = () => {
    dragRef.current = null;
    setDragged(null);
    setDropTarget(null);
  };
  const isAfter = (event: React.DragEvent<HTMLElement>, horizontal = false) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (horizontal) {
      return event.clientX > bounds.left + bounds.width / 2;
    }
    return event.clientY > bounds.top + bounds.height / 2;
  };

  const disabled = order.pending || order.conflict;
  const groups = [...(order.tiers || []), { id: null, name: "Unassigned" }];
  const visibleIds = displayEntries.map(e => e.canonicalPlayerId);
  const canGenerate = !disabled && order.entries.length > 0 && (order.tiers?.length || 0) > 0;

  return (
    <section aria-label="Tier board" className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Single continuous list. Drag tiers to adjust boundaries, or drag players across tiers.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!canGenerate} onClick={() => {
            const hasAssignments = order.entries.some(e => e.tierId !== null && e.tierId !== undefined);
            if (hasAssignments && !window.confirm("This will replace all your current tier assignments. Are you sure?")) {
              return;
            }
            order.generateTiers();
          }}>
            Generate Tier List
          </Button>
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => order.manageTier("add")}>
            <Plus className="mr-1 h-4 w-4" /> Add Tier
          </Button>
        </div>
      </div>

      <div className="rounded-xl border border-border/50 bg-card/30 overflow-hidden">
        {groups.map((tier, tierIndex) => {
          const isUnassigned = tier.id === null;
          const members = displayEntries.filter(e => (e.tierId ?? null) === tier.id);
          const count = order.entries.filter(e => (e.tierId ?? null) === tier.id).length;

          return (
            <div key={tier.id ?? "unassigned"} role="region" aria-label={`Tier ${tier.name}`} className="flex flex-col border-b border-border/50 last:border-b-0">
              <div
                onDragOver={e => {
                  const item = readDrag(e);
                  if (!item || disabled) return;
                  e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move";
                  const after = isAfter(e);
                  if (dropTarget?.type !== "tier" || dropTarget.id !== tier.id || dropTarget.after !== after) {
                    setDropTarget({ type: "tier", id: tier.id, after });
                  }
                }}
                onDrop={e => {
                  e.preventDefault(); e.stopPropagation();
                  const item = readDrag(e);
                  if (!item || disabled) return;
                  const after = isAfter(e);
                  if (item.type === "player") {
                    if (tier.id) {
                      order.moveTier(visibleIds, item.id, tier.id, null, false);
                    } else {
                      order.moveTier(visibleIds, item.id, null, null, false);
                    }
                  } else {
                    let precedingCount = 0;
                    for (const t of groups) {
                      if (t.id === tier.id) break;
                      precedingCount += order.entries.filter(e => (e.tierId ?? null) === t.id).length;
                    }
                    if (after) {
                      precedingCount += order.entries.filter(e => (e.tierId ?? null) === tier.id).length;
                    }
                    const beforePlayerId = precedingCount < order.entries.length ? order.entries[precedingCount].canonicalPlayerId : null;
                    order.moveBoundary(item.id, beforePlayerId);
                  }
                  clearDrag();
                }}
                className={`group flex items-center justify-between px-3 py-2 transition-colors ${getTierColorClass(tierIndex, isUnassigned)} ${dragged?.type === "tier" && dragged.id === tier.id ? "opacity-50 ring-1 ring-primary" : ""}`}
                style={{
                  boxShadow: dropTarget?.type === "tier" && dropTarget.id === tier.id
                    ? (dropTarget.after ? "inset 0 -3px 0 hsl(var(--primary))" : "inset 0 3px 0 hsl(var(--primary))")
                    : undefined
                }}
              >
                <div className="flex items-center gap-2">
                  {!isUnassigned && (
                    <button
                      type="button"
                      aria-label={`Drag tier ${tier.name}`}
                      title={`Drag tier ${tier.name}`}
                      draggable={!disabled}
                      onDragStart={e => {
                        if (disabled) { e.preventDefault(); return; }
                        startDrag(e, { type: "tier", id: tier.id! });
                      }}
                      onDragEnd={clearDrag}
                      className="inline-flex cursor-grab rounded-sm p-1 opacity-70 hover:opacity-100 active:cursor-grabbing"
                    >
                      <GripVertical className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  <h3 className="font-display text-lg font-bold">{tier.name}</h3>
                  <span className="text-xs opacity-70 ml-2">{members.length} / {count}</span>
                </div>
                {!isUnassigned && (
                  <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move boundary ${tier.name} up`} disabled={disabled} onClick={() => order.shiftBoundary(tier.id!, -1)}><ArrowUp className="h-3.5 w-3.5 text-muted-foreground" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move boundary ${tier.name} down`} disabled={disabled} onClick={() => order.shiftBoundary(tier.id!, 1)}><ArrowDown className="h-3.5 w-3.5 text-muted-foreground" /></Button>
                    <div className="h-4 w-px bg-border/50 mx-1"></div>
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Rename tier ${tier.name}`} disabled={disabled} onClick={() => {
                      const name = window.prompt("Tier name", tier.name);
                      if (name) order.manageTier("rename", tier.id!, name);
                    }}><Pencil className="h-3.5 w-3.5" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move tier ${tier.name} up`} disabled={disabled || tierIndex === 0} onClick={() => order.manageTier("up", tier.id!)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move tier ${tier.name} down`} disabled={disabled || tierIndex === (order.tiers?.length || 1) - 1} onClick={() => order.manageTier("down", tier.id!)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Delete tier ${tier.name}`} disabled={disabled || count > 0} title={count ? "Move all players out before deleting" : "Delete empty tier"} onClick={() => order.manageTier("delete", tier.id!)}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                )}
              </div>

              {members.length === 0 && !isUnassigned && (
                <div
                  data-empty-tier-id={tier.id}
                  className={`px-4 py-2 text-center text-xs text-muted-foreground/60 italic border-b border-border/50 bg-card/20 ${dropTarget?.type === "tier" && dropTarget.id === tier.id && dropTarget.after ? "ring-1 ring-primary" : ""}`}
                  onDragOver={e => {
                    const item = readDrag(e);
                    if (!item || disabled) return;
                    e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move";
                    if (dropTarget?.type !== "tier" || dropTarget.id !== tier.id || dropTarget.after !== true) {
                      setDropTarget({ type: "tier", id: tier.id!, after: true });
                    }
                  }}
                  onDrop={e => {
                    e.preventDefault(); e.stopPropagation();
                    const item = readDrag(e);
                    if (item?.type === "player" && !disabled) {
                       order.moveTier(visibleIds, item.id, tier.id, null, false);
                    }
                    clearDrag();
                  }}
                >
                  {count > 0 ? "No matching players in this tier." : "Empty tier. Drop players here."}
                </div>
              )}

              {members.length > 0 && (
                <div className="flex flex-wrap content-start gap-2 p-3 bg-card/10">
                  {members.map((entry, index) => {
                    const id = entry.canonicalPlayerId;
                    return (
                      <PlayerRow
                        compact
                        key={id}
                        entry={entry}
                        posRank={posRanks[id] || "—"}
                        comparisonBasis={comparisonBasis}
                        compareMode={compareMode}
                        isMarketSort={false}
                        onOpenPlayer={() => onOpenPlayer?.(id)}
                        disabled={disabled}
                        canMoveUp={visibleIds.indexOf(id) > 0}
                        canMoveDown={visibleIds.indexOf(id) < visibleIds.length - 1}
                        onMoveUp={() => {
                           const vIndex = visibleIds.indexOf(id);
                           if (vIndex > 0) order.moveTier(visibleIds, id, entry.tierId ?? null, visibleIds[vIndex - 1], false);
                        }}
                        onMoveDown={() => {
                           const vIndex = visibleIds.indexOf(id);
                           if (vIndex < visibleIds.length - 1) order.moveTier(visibleIds, id, entry.tierId ?? null, visibleIds[vIndex + 1], true);
                        }}
                        dragging={dragged?.type === "player" && dragged.id === id}
                        dropEdge={dropTarget?.type === "player" && dropTarget.id === id ? (dropTarget.after ? "right" : "left") : undefined}
                        onDragStart={e => {
                          if (disabled) { e.preventDefault(); return; }
                          startDrag(e, { type: "player", id });
                        }}
                        onDragOver={e => {
                          const item = readDrag(e);
                          if (!item || disabled) return;
                          e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move";
                          const after = isAfter(e, true);
                          if (dropTarget?.type !== "player" || dropTarget.id !== id || dropTarget.after !== after) {
                            setDropTarget({ type: "player", id, after });
                          }
                        }}
                        onDrop={e => {
                          e.preventDefault(); e.stopPropagation();
                          const item = readDrag(e);
                          if (!item || disabled) return;
                          const after = isAfter(e, true);

                          if (item.type === "player" && item.id !== id) {
                             order.moveTier(visibleIds, item.id, entry.tierId ?? null, id, after);
                          } else if (item.type === "tier") {
                             const targetIdx = order.entries.findIndex(e => e.canonicalPlayerId === id);
                             const finalIdx = after ? targetIdx + 1 : targetIdx;
                             const beforePlayerId = finalIdx < order.entries.length ? order.entries[finalIdx].canonicalPlayerId : null;
                             order.moveBoundary(item.id, beforePlayerId);
                          }

                          clearDrag();
                        }}
                        onDragEnd={clearDrag}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
