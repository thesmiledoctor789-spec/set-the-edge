import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import type { RankingSetEntry } from "@workspace/api-client-react";
import type { DragEventHandler } from "react";
import { ArrowUp, ArrowDown, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PlayerRowProps {
  entry: RankingSetEntry;
  disabled?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  dragging?: boolean;
  dropEdge?: "top" | "bottom";
  onDragStart?: DragEventHandler<HTMLDivElement>;
  onDragOver?: DragEventHandler<HTMLDivElement>;
  onDrop?: DragEventHandler<HTMLDivElement>;
  onDragEnd?: DragEventHandler<HTMLDivElement>;
}

function getPositionColorClass(position: string | null) {
  switch (position) {
    case "RB":
      // Rankings uses the requested blue RB treatment, reusing the brand blue.
      return "bg-pos-te/10 text-pos-te border-pos-te/20";
    case "WR":
      return "bg-destructive/10 text-destructive border-destructive/20";
    case "QB":
      return "bg-pos-qb/10 text-pos-qb border-pos-qb/20";
    case "TE":
      return "bg-pos-te/10 text-pos-te border-pos-te/20";
    case "K":
      return "bg-pos-k/10 text-pos-k border-pos-k/20";
    default:
      return "bg-muted/50 text-muted-foreground border-border";
  }
}

function getInitials(name: string) {
  const safeName = name.trim() || "Unknown player";
  const parts = safeName.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return safeName.substring(0, 2).toUpperCase();
}

export function PlayerRow({ entry, disabled, canMoveUp, canMoveDown, onMoveUp, onMoveDown, dragging, dropEdge, ...dragEvents }: PlayerRowProps) {
  const positionClass = getPositionColorClass(entry.position);
  
  const safeName = entry.playerName?.trim() || "Unknown player";
  
  const rank = typeof entry.rank === "number" && Number.isFinite(entry.rank) && !Number.isNaN(entry.rank) 
    ? entry.rank 
    : "—";

  // Note: the backend uses `marketValue` as defined by the augmented schema or worker
  const mv = (entry as any).marketValue;
  const hasValue = typeof mv === "number" && Number.isFinite(mv) && !Number.isNaN(mv);
  const formattedValue = hasValue ? `$${mv}` : "—";

  return (
    <div {...dragEvents} draggable={!disabled} data-player-id={entry.canonicalPlayerId}
      style={{ touchAction: "pan-y", boxShadow: dropEdge === "top" ? "inset 0 3px 0 hsl(var(--primary))" : dropEdge === "bottom" ? "inset 0 -3px 0 hsl(var(--primary))" : undefined }}
      className={`flex items-center gap-1 p-2 sm:p-4 transition-colors duration-150 motion-reduce:transition-none ${disabled ? "cursor-wait" : "cursor-grab active:cursor-grabbing"} ${dragging ? "bg-primary/15 ring-1 ring-inset ring-primary" : "hover:bg-card/50"}`}>
      <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="w-7 sm:w-14 flex-shrink-0 text-center font-display text-lg font-bold text-muted-foreground">
        {rank}
      </div>
      
      <Avatar className="hidden sm:flex h-12 w-12 border border-border/50 shadow-sm">
        <AvatarFallback className="bg-card text-xs font-semibold text-muted-foreground">
          {getInitials(safeName)}
        </AvatarFallback>
      </Avatar>

      <div className="ml-3 sm:ml-4 flex flex-1 flex-col min-w-0">
        <span className="truncate text-base font-semibold leading-tight text-foreground sm:text-lg">
          {safeName}
        </span>
        <div className="mt-1 flex items-center gap-2 text-xs">
          <span className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${positionClass}`}>
            {entry.position || "UNK"}
          </span>
          <span className="text-muted-foreground font-medium uppercase tracking-wider">
            {entry.team || "—"}
          </span>
        </div>
      </div>

      {/* Tier placeholder */}
      <div className="hidden sm:flex w-24 flex-shrink-0 items-center justify-center opacity-30" title="Tier indicator placeholder">
        <div className="h-1.5 w-12 rounded-full bg-border/50"></div>
      </div>

      <div className="ml-1 flex w-12 sm:w-24 flex-shrink-0 flex-col items-end justify-center text-right">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/70 mb-1">
          Value
        </span>
        <span className="font-display text-sm font-bold sm:text-base">
          {formattedValue}
        </span>
      </div>
      <div className="ml-1 flex shrink-0 flex-col sm:flex-row" onDragStart={event => event.preventDefault()}>
        <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label={`Move ${safeName} up`} title="Move up"
          disabled={disabled || !canMoveUp} onClick={onMoveUp}><ArrowUp className="h-4 w-4" aria-hidden="true" /></Button>
        <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label={`Move ${safeName} down`} title="Move down"
          disabled={disabled || !canMoveDown} onClick={onMoveDown}><ArrowDown className="h-4 w-4" aria-hidden="true" /></Button>
      </div>
    </div>
  );
}
