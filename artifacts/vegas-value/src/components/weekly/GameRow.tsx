// A single collapsible game on the weekly board. Collapsed: AWAY @ HOME +
// kickoff + game-level markets (ML/Spread/Total). Expanded: lazily fetched
// player props. Default collapsed.
import { ChevronDown, ChevronRight } from "lucide-react";
import type { BoardEvent } from "@/lib/weekly/weeklyModels";
import { formatKickoff } from "@/lib/weekly/weeklyFormat";
import { useEventProps } from "@/hooks/useEventProps";
import { GameMarkets } from "./GameMarkets";
import { PlayerPropsPanel } from "./PlayerPropsPanel";
import { cn } from "@/lib/utils";

export function GameRow({
  event,
  expanded,
  onToggle,
}: {
  event: BoardEvent;
  expanded: boolean;
  onToggle: () => void;
}) {
  // Only fetch props while this row is expanded.
  const { data, loading, error } = useEventProps(expanded ? event.eventId : null);

  return (
    <div
      className="overflow-hidden rounded-lg border border-border/60 bg-card"
      data-testid={`game-row-${event.eventId}`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={cn(
          "flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-secondary/40",
        )}
        data-testid={`game-toggle-${event.eventId}`}
      >
        {expanded ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-extrabold tracking-tight">
            <span className="text-foreground">{event.awayTeam}</span>
            <span className="mx-1 text-muted-foreground">@</span>
            <span className="text-foreground">{event.homeTeam}</span>
          </span>
          <span className="text-xs text-muted-foreground">
            {formatKickoff(event.startsAt) || "Time TBD"}
          </span>
        </span>
        {event.playerPropsAvailable && (
          <span className="ml-auto rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">
            Props
          </span>
        )}
      </button>

      <div className="border-t border-border/40 px-3 py-2">
        <GameMarkets event={event} />
      </div>

      {expanded && (
        <div className="border-t border-border/40 bg-background/30 px-3 py-3" data-testid={`game-props-${event.eventId}`}>
          <div className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Player Props
          </div>
          {event.playerPropsAvailable ? (
            <PlayerPropsPanel data={data} loading={loading} error={error} />
          ) : (
            <div className="py-3 text-center text-xs italic text-muted-foreground/70">
              No player props available for this game.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
