// A single collapsible game on the weekly board. Collapsed: AWAY @ HOME +
// kickoff + game-level markets (ML/Spread/Total). Expanded: lazily fetched
// player props. Default collapsed. When navigated to from a discrepancy card
// (`focus` present) it highlights the relevant game market or, for a player
// prop, opens the props panel focused on that player's market.
import { useEffect, useRef } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { BoardEvent } from "@/lib/weekly/weeklyModels";
import type { MarketClass } from "@/lib/weekly/discrepancyModels";
import { formatKickoff } from "@/lib/weekly/weeklyFormat";
import { useEventProps } from "@/hooks/useEventProps";
import { useParlayOptional } from "@/hooks/useParlay";
import { GameMarkets } from "./GameMarkets";
import { PlayerPropsPanel } from "./PlayerPropsPanel";
import { cn } from "@/lib/utils";

/** What to highlight when the board is navigated from a discrepancy card. */
export interface GameFocus {
  eventId: string;
  marketClass: MarketClass;
  marketKey: string;
  playerName?: string | null;
}

export function GameRow({
  event,
  expanded,
  onToggle,
  focus,
  registerRef,
  responseUpdated = null,
}: {
  event: BoardEvent;
  expanded: boolean;
  onToggle: () => void;
  focus?: GameFocus | null;
  registerRef?: (id: string, el: HTMLDivElement | null) => void;
  /** Board-level lastSuccessfulUpdate — fallback timestamp for parlay legs. */
  responseUpdated?: string | null;
}) {
  // Only fetch props while this row is expanded.
  const { data, loading, error } = useEventProps(expanded ? event.eventId : null);

  // Retain the fetched props payload in the parlay store so the slip can
  // re-verify prop legs (line change / removed / stale) without any new fetch.
  const { recordPropSnapshot } = useParlayOptional();
  useEffect(() => {
    if (data) recordPropSnapshot(data);
  }, [data, recordPropSnapshot]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    registerRef?.(event.eventId, containerRef.current);
    return () => registerRef?.(event.eventId, null);
  }, [event.eventId, registerRef]);

  const gameMarketFocus =
    focus && focus.marketClass === "game" ? focus.marketKey : null;
  const propFocus =
    focus && focus.marketClass === "player_prop"
      ? { playerName: focus.playerName ?? null, marketKey: focus.marketKey }
      : null;

  return (
    <div
      ref={containerRef}
      className={cn(
        "overflow-hidden rounded-lg border bg-card transition-colors",
        focus ? "border-primary/60 ring-1 ring-primary/40" : "border-border/60",
      )}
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
        <GameMarkets event={event} highlightMarket={gameMarketFocus} responseUpdated={responseUpdated} />
      </div>

      {expanded && (
        <div className="border-t border-border/40 bg-background/30 px-3 py-3" data-testid={`game-props-${event.eventId}`}>
          <div className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Player Props
          </div>
          {event.playerPropsAvailable ? (
            <PlayerPropsPanel
              data={data}
              loading={loading}
              error={error}
              focus={propFocus}
            />
          ) : (
            <div
              className="rounded-md border border-border/50 bg-background/40 px-4 py-6 text-center"
              data-testid={`game-props-none-${event.eventId}`}
            >
              <div className="text-xs font-bold text-foreground">
                No player props posted yet
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Sportsbooks haven't posted player props for this game. Check back
                closer to kickoff.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
