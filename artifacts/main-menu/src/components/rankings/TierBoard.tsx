import { useState } from "react";
import type { RankingSetEntry } from "@workspace/api-client-react";
import { ArrowUp, ArrowDown, Plus, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getPositionColorClass } from "./PlayerRow";
import { PlayerHeadshot } from "./PlayerHeadshot";
import type { useRankingOrder } from "./use-ranking-order";

interface Props {
  order: ReturnType<typeof useRankingOrder>;
  visible: RankingSetEntry[];
}

export function TierBoard({ order, visible }: Props) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [edge, setEdge] = useState<{ id: string; after: boolean } | null>(null);
  const disabled = order.pending || order.conflict;
  const visibleIds = visible.map(e => e.canonicalPlayerId);
  const eagerHeadshotIds = new Set(visibleIds.slice(0, 12));
  const tiers = order.tiers ?? [];
  const groups = [...tiers, { id: null, name: "Unassigned" }];
  const clearDrag = () => { setDragged(null); setEdge(null); };
  const move = (id: string, tierId: string | null, target: string | null = null, after = false) => {
    order.moveTier(visibleIds, id, tierId, target, after);
    clearDrag();
  };
  return <section aria-label="Tier board" className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground">One ranking, two views. Drop on a card edge or append at the end of a tier.</p>
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => order.manageTier("add")}><Plus className="mr-1 h-4 w-4" />Add Tier</Button>
    </div>
    {groups.map((tier, tierIndex) => {
      const members = visible.filter(e => (e.tierId ?? null) === tier.id);
      const count = order.entries.filter(e => (e.tierId ?? null) === tier.id).length;
      return <section key={tier.id ?? "unassigned"} aria-label={`Tier ${tier.name}`} className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card/30">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-primary/5 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="break-all font-display text-lg font-bold text-primary">{tier.name}</h3>
            <span className="shrink-0 text-xs text-muted-foreground">{members.length} / {count}</span>
          </div>
          {tier.id !== null && <div className="flex shrink-0 items-center">
            <Button size="icon" variant="ghost" className="h-9 w-9" aria-label={`Rename tier ${tier.name}`} disabled={disabled} onClick={() => {
              const name = window.prompt("Tier name", tier.name);
              if (name !== null) order.manageTier("rename", tier.id!, name);
            }}><Pencil className="h-3.5 w-3.5" /></Button>
            <Button size="icon" variant="ghost" className="h-9 w-9" aria-label={`Move tier ${tier.name} up`} disabled={disabled || tierIndex === 0} onClick={() => order.manageTier("up", tier.id!)}><ArrowUp className="h-3.5 w-3.5" /></Button>
            <Button size="icon" variant="ghost" className="h-9 w-9" aria-label={`Move tier ${tier.name} down`} disabled={disabled || tierIndex === tiers.length - 1} onClick={() => order.manageTier("down", tier.id!)}><ArrowDown className="h-3.5 w-3.5" /></Button>
            <Button size="icon" variant="ghost" className="h-9 w-9" aria-label={`Delete tier ${tier.name}`} title={count ? "Move all players out before deleting" : "Delete empty tier"} disabled={disabled || count > 0} onClick={() => order.manageTier("delete", tier.id!)}><Trash2 className="h-3.5 w-3.5" /></Button>
          </div>}
        </header>
        <div className="flex min-w-0 flex-wrap gap-2 p-3" onDragOver={event => {
          if (dragged && !disabled) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }
        }} onDrop={event => { event.preventDefault(); if (dragged && !disabled) move(dragged, tier.id); }}>
          {members.map((entry, index) => {
            const id = entry.canonicalPlayerId;
            const name = entry.playerName?.trim() || "Unknown player";
            return <article key={id} data-player-id={id} draggable={!disabled} aria-label={`${name}, rank ${entry.rank}`}
              className={`relative w-full min-w-0 rounded-lg border bg-card p-2 transition-colors sm:w-52 ${dragged === id ? "border-primary opacity-60" : "border-border/60"} ${edge?.id === id ? "ring-1 ring-primary" : ""}`}
              style={{ touchAction: "pan-y", boxShadow: edge?.id === id ? `inset ${edge.after ? "-4" : "4"}px 0 0 hsl(var(--primary))` : undefined }}
              onDragStart={event => {
                if (disabled) { event.preventDefault(); return; }
                event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", id); setDragged(id);
              }} onDragEnd={clearDrag} onDragOver={event => {
                if (!dragged || disabled) return;
                event.preventDefault(); event.stopPropagation();
                const bounds = event.currentTarget.getBoundingClientRect();
                const after = event.clientX > bounds.left + bounds.width / 2;
                if (edge?.id !== id || edge.after !== after) setEdge({ id, after });
              }} onDrop={event => {
                event.preventDefault(); event.stopPropagation();
                if (dragged && !disabled) move(dragged, tier.id, id, edge?.id === id && edge.after);
              }}>
              {edge?.id === id && <span className="absolute -top-2 right-1 rounded bg-primary px-1 text-[9px] font-bold text-primary-foreground">Insert {edge.after ? "after" : "before"}</span>}
              <div className="flex min-w-0 items-center gap-2">
                <PlayerHeadshot canonicalPlayerId={id} playerName={name} eager={eagerHeadshotIds.has(id)} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold" title={name}>{name}</p>
                  <div className="mt-1 flex items-center gap-1.5 text-[10px]">
                    <span className={`rounded border px-1 font-bold ${getPositionColorClass(entry.position)}`}>{entry.position || "UNK"}</span>
                    <span className="text-muted-foreground">{entry.team || "—"}</span>
                    <span className="ml-auto text-muted-foreground">#{entry.rank}</span>
                  </div>
                </div>
              </div>
              <div className="mt-2 flex min-w-0 items-center gap-1" onDragStart={event => event.preventDefault()}>
                <Button className="h-8 w-8 shrink-0" size="icon" variant="ghost" aria-label={`Move ${name} up`} disabled={disabled || index === 0} onClick={() => move(id, tier.id, members[index - 1].canonicalPlayerId)}><ArrowUp className="h-3 w-3" /></Button>
                <Button className="h-8 w-8 shrink-0" size="icon" variant="ghost" aria-label={`Move ${name} down`} disabled={disabled || index === members.length - 1} onClick={() => move(id, tier.id, members[index + 1].canonicalPlayerId, true)}><ArrowDown className="h-3 w-3" /></Button>
                <select aria-label={`Move ${name} to tier`} className="h-8 min-w-0 flex-1 rounded border border-border bg-background px-1 text-xs" disabled={disabled} value={tier.id ?? ""} onChange={event => move(id, event.target.value || null)}>
                  {groups.map(group => <option key={group.id ?? ""} value={group.id ?? ""}>{group.name}</option>)}
                </select>
              </div>
            </article>;
          })}
          <div aria-label={`Append to tier ${tier.name}`} className={`flex min-h-12 w-full items-center justify-center rounded-md border border-dashed px-2 py-3 text-center text-xs text-muted-foreground ${dragged ? "border-primary/70 bg-primary/5" : "border-border/50"}`}
            onDragEnter={() => setEdge(null)}>
            {members.length ? "Drop here to append" : count ? "No matching players · drop here to append" : "Empty tier · drop here"}
          </div>
        </div>
      </section>;
    })}
  </section>;
}