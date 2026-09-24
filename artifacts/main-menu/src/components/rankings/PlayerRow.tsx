import type { RankingSetEntry } from "@workspace/api-client-react";
import type { DragEventHandler } from "react";
import { ArrowUp, ArrowDown, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getInitials, PlayerHeadshot } from "./PlayerHeadshot";

interface PlayerRowProps {
  entry: RankingSetEntry;
  tierName?: string;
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
  eagerHeadshot?: boolean;
  posRank: string;
  compareMode: boolean;
  isMarketSort: boolean;
}

export function getPositionColorClass(position: string | null) {
  switch (position) {
    case "RB":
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

export { getInitials };

export function PlayerRow({ entry, tierName, disabled, canMoveUp, canMoveDown, onMoveUp, onMoveDown, dragging, dropEdge, eagerHeadshot, posRank, compareMode, isMarketSort, ...dragEvents }: PlayerRowProps) {
  const positionClass = getPositionColorClass(entry.position);
  const safeName = entry.playerName?.trim() || "Unknown player";

  const userRank = typeof entry.rank === "number" && Number.isFinite(entry.rank) && !Number.isNaN(entry.rank) ? entry.rank : null;
  const rankDisplay = userRank !== null ? userRank : "—";

  const mRank = entry.marketRank;
  const marketRank = typeof mRank === "number" && Number.isFinite(mRank) && !Number.isNaN(mRank) ? mRank : null;

  const diff = marketRank !== null && userRank !== null ? marketRank - userRank : null;
  const diffDisplay = diff === null ? "—" : diff === 0 ? "—" : diff > 0 ? `+${diff}` : `${diff}`;
  const diffColor = diff === null || diff === 0 ? "text-muted-foreground" : diff > 0 ? "text-emerald-500" : "text-destructive";

  return (
    <div {...dragEvents} draggable={!disabled && !isMarketSort} data-player-id={entry.canonicalPlayerId}
      style={{ touchAction: "pan-y", boxShadow: dropEdge === "top" ? "inset 0 3px 0 hsl(var(--primary))" : dropEdge === "bottom" ? "inset 0 -3px 0 hsl(var(--primary))" : undefined }}
      className={`flex items-center gap-1 p-2 sm:p-4 transition-colors duration-150 motion-reduce:transition-none ${(disabled || isMarketSort) ? "cursor-wait" : "cursor-grab active:cursor-grabbing"} ${dragging ? "bg-primary/15 ring-1 ring-inset ring-primary" : "hover:bg-card/50"}`}>
      <GripVertical className={`h-4 w-4 shrink-0 ${(disabled || isMarketSort) ? "text-muted-foreground/30" : "text-muted-foreground"}`} aria-hidden="true" />
      <div className="w-7 sm:w-16 flex-shrink-0 text-center font-display text-lg font-bold text-muted-foreground">
        {rankDisplay}
      </div>

      <PlayerHeadshot canonicalPlayerId={entry.canonicalPlayerId} playerName={safeName} eager={eagerHeadshot} />

      <div className="ml-2 sm:ml-3 flex flex-1 flex-col min-w-0">
        <span className="truncate text-base font-semibold leading-tight text-foreground sm:text-lg">
          {safeName}
        </span>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
          <span className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${positionClass}`}>
            {entry.position || "UNK"}
          </span>
          <span className="text-muted-foreground font-medium uppercase tracking-wider">
            {entry.team || "—"}
          </span>
        </div>
        {compareMode && (
           <div className="mt-1 flex sm:hidden items-center gap-2 text-[10px] font-medium">
             <span className="text-muted-foreground">Market {marketRank !== null ? `#${marketRank}` : "—"}</span>
             <span className="text-muted-foreground">·</span>
             <span className={diffColor}>{diffDisplay}</span>
           </div>
        )}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-4">
        <div className="flex w-10 sm:w-12 items-center justify-end">
          <span className="font-display text-sm font-bold text-muted-foreground">
            {posRank}
          </span>
        </div>

        {compareMode && (
          <div className="hidden sm:flex items-center gap-4">
            <div className="flex w-10 sm:w-16 items-center justify-end">
              <span className="font-display text-sm font-bold text-muted-foreground" title="Market Rank">
                {marketRank !== null ? `#${marketRank}` : "—"}
              </span>
            </div>
            <div className="flex w-10 sm:w-16 items-center justify-end">
              <span className={`font-display text-sm font-bold ${diffColor}`} title="Difference">
                {diffDisplay}
              </span>
            </div>
          </div>
        )}

        <div className="ml-1 flex shrink-0 flex-col sm:flex-row" onDragStart={event => event.preventDefault()}>
          <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label={`Move ${safeName} up`} title="Move up"
            disabled={disabled || !canMoveUp || isMarketSort} onClick={onMoveUp}><ArrowUp className="h-4 w-4" aria-hidden="true" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label={`Move ${safeName} down`} title="Move down"
            disabled={disabled || !canMoveDown || isMarketSort} onClick={onMoveDown}><ArrowDown className="h-4 w-4" aria-hidden="true" /></Button>
        </div>
      </div>
    </div>
  );
}
