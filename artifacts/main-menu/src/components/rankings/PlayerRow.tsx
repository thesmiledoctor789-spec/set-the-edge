import type { RankingSetEntry } from "@workspace/api-client-react";
import type { DragEventHandler } from "react";
import { ArrowUp, ArrowDown, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getInitials, PlayerHeadshot } from "./PlayerHeadshot";
import { marketDifference, type ComparisonBasis } from "./ranking-presentation";

interface PlayerRowProps {
  entry: RankingSetEntry;
  tierName?: string;
  disabled?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  dragging?: boolean;
  dropEdge?: "top" | "bottom" | "left" | "right";
  onDragStart?: DragEventHandler<HTMLDivElement>;
  onDragOver?: DragEventHandler<HTMLDivElement>;
  onDrop?: DragEventHandler<HTMLDivElement>;
  onDragEnd?: DragEventHandler<HTMLDivElement>;
  eagerHeadshot?: boolean;
  posRank: string;
  compareMode: boolean;
  comparisonBasis?: ComparisonBasis;
  isMarketSort: boolean;
  compact?: boolean;
  onOpenPlayer?: () => void;
  /** Click-to-move (list view): "picked" is the player being moved, "target" is any other row while one is picked. */
  moveState?: "idle" | "picked" | "target";
  movingName?: string;
  onPick?: () => void;
}

export function getPositionColorClass(position: string | null) {
  switch (position) {
    case "RB":
      return "bg-[#00ceb8] text-[#022047] border-transparent";
    case "WR":
      return "bg-[#58a7ff] text-[#022047] border-transparent";
    case "QB":
      return "bg-[#ff2a6d] text-[#022047] border-transparent";
    case "TE":
      return "bg-[#ffae58] text-[#022047] border-transparent";
    case "K":
      return "bg-pos-k/10 text-pos-k border-pos-k/20";
    default:
      return "bg-muted/50 text-muted-foreground border-border";
  }
}

export { getInitials };

export function PlayerRow({ entry, tierName, disabled, canMoveUp, canMoveDown, onMoveUp, onMoveDown, dragging, dropEdge, eagerHeadshot, posRank, compareMode, comparisonBasis = "overall", isMarketSort, compact, onOpenPlayer, moveState = "idle", movingName, onPick, ...dragEvents }: PlayerRowProps) {
  const positionClass = getPositionColorClass(entry.position);
  const safeName = entry.playerName?.trim() || "Unknown player";

  const userRank = typeof entry.rank === "number" && Number.isFinite(entry.rank) && !Number.isNaN(entry.rank) ? entry.rank : null;
  const rankDisplay = userRank !== null ? userRank : "-";

  const mRank = entry.marketRank;
  const marketRank = typeof mRank === "number" && Number.isFinite(mRank) && !Number.isNaN(mRank) ? mRank : null;

  const diff = marketDifference(entry, comparisonBasis, posRank);
  const diffDisplay = diff === null ? "-" : diff === 0 ? "-" : diff > 0 ? `+${diff}` : `${diff}`;
  const diffColor = diff === null || diff === 0 ? "text-muted-foreground" : diff > 0 ? "text-emerald-500" : "text-destructive";
  const marketLabel = comparisonBasis === "position"
    ? (entry.position && entry.marketPositionRank ? `${entry.position}${entry.marketPositionRank}` : "-")
    : (marketRank !== null ? `#${marketRank}` : "-");
  const differenceTitle = !entry.tierId ? "Untiered - not scored as a trade target"
    : comparisonBasis === "position" ? `You: ${posRank} · Market: ${marketLabel}` : "Difference";
  const marketBadge = comparisonBasis === "position" && marketLabel !== "-"
    ? <span className={`inline-flex rounded-sm border px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${positionClass}`}>{marketLabel}</span>
    : marketLabel;

  const canPick = !!onPick && !disabled && !isMarketSort;
  const isPicked = moveState === "picked";
  const isTarget = moveState === "target" && canPick;

  if (compact) {
    return (
      <div {...dragEvents} draggable={!disabled && !isMarketSort} data-player-id={entry.canonicalPlayerId}
        style={{
          touchAction: "pan-y",
          boxShadow: dropEdge === "left" ? "inset 3px 0 0 hsl(var(--primary))" : dropEdge === "right" ? "inset -3px 0 0 hsl(var(--primary))" : undefined
        }}
        className={`flex items-center gap-2 rounded-md border p-1.5 pr-2 transition-colors duration-150 motion-reduce:transition-none ${(disabled || isMarketSort) ? "cursor-wait" : "cursor-grab active:cursor-grabbing"} ${dragging ? "bg-primary/15 border-primary ring-1 ring-inset ring-primary" : "bg-card/50 hover:bg-card border-border/50"}`}>
        <GripVertical className={`h-3 w-3 shrink-0 ${(disabled || isMarketSort) ? "text-muted-foreground/30" : "text-muted-foreground"}`} aria-hidden="true" />
        <div className="w-5 text-center font-display text-xs font-bold text-muted-foreground">
          {rankDisplay}
        </div>
        <button type="button" onClick={onOpenPlayer} className="scale-75 origin-left -ml-1 hover:opacity-80 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-full">
          <PlayerHeadshot canonicalPlayerId={entry.canonicalPlayerId} playerName={safeName} eager={eagerHeadshot} />
        </button>
        <div className="flex flex-col min-w-0 -ml-1">
          <button type="button" onClick={onOpenPlayer} className="truncate text-left text-sm font-semibold leading-tight text-foreground hover:text-primary transition-colors focus-visible:outline-none focus-visible:underline max-w-[100px]">
            {safeName}
          </button>
          <div className="mt-0.5 flex flex-col gap-0.5">
            <div className="flex items-center gap-1.5 text-[10px]">
              <span className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 font-bold tracking-wider ${positionClass}`}>
                {posRank !== "-" ? posRank : entry.position || "UNK"}
              </span>
              <span className="text-muted-foreground font-medium uppercase tracking-wider">
                {entry.team || "-"}
              </span>
            </div>
            {compareMode && (
              <div className="flex items-center gap-1.5 text-[9px] font-medium">
                <span className="text-muted-foreground">Mkt {marketBadge}</span>
                <span className="text-muted-foreground">·</span>
                <span className={diffColor} title={differenceTitle}>{diffDisplay}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-col ml-1 -mr-1" onDragStart={event => event.preventDefault()}>
          <button type="button" className="flex h-5 w-5 items-center justify-center text-muted-foreground hover:bg-muted/50 hover:text-foreground disabled:opacity-30 rounded-t-sm" disabled={disabled || !canMoveUp || isMarketSort} onClick={onMoveUp} aria-label={`Move ${safeName} up`} title="Move up"><ArrowUp className="h-3 w-3" /></button>
          <button type="button" className="flex h-5 w-5 items-center justify-center text-muted-foreground hover:bg-muted/50 hover:text-foreground disabled:opacity-30 rounded-b-sm" disabled={disabled || !canMoveDown || isMarketSort} onClick={onMoveDown} aria-label={`Move ${safeName} down`} title="Move down"><ArrowDown className="h-3 w-3" /></button>
        </div>
      </div>
    );
  }

  return (
    <div {...dragEvents} draggable={!disabled && !isMarketSort} data-player-id={entry.canonicalPlayerId}
      style={{ touchAction: "pan-y", boxShadow: dropEdge === "top" ? "inset 0 3px 0 hsl(var(--primary))" : dropEdge === "bottom" ? "inset 0 -3px 0 hsl(var(--primary))" : undefined }}
      data-testid="ranking-list-row"
      data-move-state={moveState}
      // While a player is picked up, a click anywhere on another row places
      // them there, so the row's own buttons stand down for that one click.
      onClickCapture={isTarget ? event => { event.preventDefault(); event.stopPropagation(); onPick?.(); } : undefined}
      onClick={canPick && !isTarget ? event => { if (!(event.target as HTMLElement).closest("button")) onPick?.(); } : undefined}
      className={`flex min-h-0 items-center gap-1 px-2 py-1 sm:px-3 sm:py-1 transition-colors duration-150 motion-reduce:transition-none ${(disabled || isMarketSort) ? "cursor-wait" : isTarget ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"} ${dragging || isPicked ? "bg-primary/15 ring-1 ring-inset ring-primary" : isTarget ? "hover:bg-primary/10" : "hover:bg-card/50"}`}>
      {canPick ? (
        <button type="button" aria-pressed={isPicked} onClick={onPick}
          aria-label={isTarget ? `Place ${movingName ?? "player"} at ${safeName}'s spot` : isPicked ? `Cancel moving ${safeName}` : `Pick up ${safeName} to move`}
          title={isTarget ? "Place here" : isPicked ? "Cancel move" : "Click to move, or drag"}
          className="-m-1 shrink-0 rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <GripVertical className={`h-3.5 w-3.5 ${isPicked ? "text-primary" : ""}`} aria-hidden="true" />
        </button>
      ) : (
        <GripVertical className={`h-3.5 w-3.5 shrink-0 ${(disabled || isMarketSort) ? "text-muted-foreground/30" : "text-muted-foreground"}`} aria-hidden="true" />
      )}
      <div className="w-7 sm:w-12 flex-shrink-0 text-center font-display text-sm sm:text-base font-bold tabular-nums text-muted-foreground">
        {rankDisplay}
      </div>

      <button type="button" onClick={onOpenPlayer} aria-label={`View ${safeName} details`} className="shrink-0 rounded-full hover:opacity-80 focus-visible:ring-2 focus-visible:ring-primary [&>*]:!h-7 [&>*]:!w-7">
        <PlayerHeadshot canonicalPlayerId={entry.canonicalPlayerId} playerName={safeName} eager={eagerHeadshot} />
      </button>

      <div className="ml-2 flex flex-1 flex-col min-w-0 sm:flex-row sm:items-center sm:gap-3">
        <button type="button" onClick={onOpenPlayer} className="truncate text-left text-sm font-semibold leading-tight text-foreground hover:text-primary transition-colors focus-visible:outline-none focus-visible:underline">
          {safeName}
        </button>
        <div className="mt-0.5 flex shrink-0 items-center gap-1.5 text-[11px] sm:mt-0">
          <span className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${positionClass}`}>
            {entry.position || "UNK"}
          </span>
          <span className="text-muted-foreground font-medium uppercase tracking-wider">
            {entry.team || "-"}
          </span>
        </div>
        {compareMode && (
           <div className="flex sm:hidden items-center gap-2 text-[10px] font-medium leading-tight">
             <span className="text-muted-foreground">Market {marketBadge}</span>
             <span className="text-muted-foreground">·</span>
             <span className={diffColor} title={differenceTitle}>{diffDisplay}</span>
           </div>
        )}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-4">
        <div className="flex w-10 sm:w-12 items-center justify-end">
          {posRank !== "-" ? (
            <span className={`inline-flex items-center rounded-sm border px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${positionClass}`}>
              {posRank}
            </span>
          ) : (
            <span className="font-display text-sm font-bold text-muted-foreground">-</span>
          )}
        </div>

        <div className="flex w-8 sm:w-10 items-center justify-center min-w-0">
          <span className="font-display text-sm font-bold text-muted-foreground truncate max-w-full" title={tierName || "-"}>
            {tierName || "-"}
          </span>
        </div>

        {compareMode && (
          <div className="hidden sm:flex items-center gap-4">
            <div className="flex w-10 sm:w-16 items-center justify-end">
              <span className="font-display text-sm font-bold text-muted-foreground" title="Market Rank">
                {marketBadge}
              </span>
            </div>
            <div className="flex w-10 sm:w-16 items-center justify-end">
              <span className={`font-display text-sm font-bold ${diffColor}`} title={differenceTitle}>
                {diffDisplay}
              </span>
            </div>
          </div>
        )}

        <div className="ml-1 flex shrink-0 flex-row" onDragStart={event => event.preventDefault()}>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`Move ${safeName} up`} title="Move up"
            disabled={disabled || !canMoveUp || isMarketSort} onClick={onMoveUp}><ArrowUp className="h-3.5 w-3.5" aria-hidden="true" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={`Move ${safeName} down`} title="Move down"
            disabled={disabled || !canMoveDown || isMarketSort} onClick={onMoveDown}><ArrowDown className="h-3.5 w-3.5" aria-hidden="true" /></Button>
        </div>
      </div>
    </div>
  );
}
