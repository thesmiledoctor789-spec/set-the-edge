// THIS WEEK view — a sportsbook odds board (NOT the fantasy player browser).
// Compact status indicator + collapsible games list + the collapsible Top-10
// discrepancy panel. Handles every empty/error state honestly; never renders
// empty tables of zeros. The discrepancy panel is COLLAPSED by default so the
// game board stays the primary experience; clicking a discrepancy scrolls to +
// expands the matching game and highlights the relevant market.
import { useCallback, useRef, useState } from "react";
import { CalendarX } from "lucide-react";
import type { WeeklyBoard } from "@/lib/weekly/weeklyModels";
import { hasEvents } from "@/lib/weekly/weeklyModels";
import type { DiscrepancyItem } from "@/lib/weekly/discrepancyModels";
import { WeeklyStatus } from "./WeeklyStatus";
import { GameRow, type GameFocus } from "./GameRow";
import { DiscrepancyPanel } from "./DiscrepancyPanel";

export function WeeklyView({
  board,
  loading,
  error,
  canRefresh,
  refreshing,
  refreshError,
  onRefresh,
}: {
  board: WeeklyBoard | null;
  loading: boolean;
  error: string | null;
  canRefresh?: boolean;
  refreshing?: boolean;
  refreshError?: string | null;
  onRefresh?: () => void;
}) {
  // Only one game expanded at a time keeps the board scannable and limits
  // concurrent props fetches.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // The market/player to highlight when navigated from a discrepancy card.
  const [focus, setFocus] = useState<GameFocus | null>(null);
  // Row refs so we can scroll a navigated game into view.
  const rowRefs = useRef(new Map<string, HTMLDivElement>());

  const registerRow = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) rowRefs.current.set(id, el);
    else rowRefs.current.delete(id);
  }, []);

  // Navigate from a discrepancy card → expand + scroll + highlight the game.
  const handleNavigate = useCallback((item: DiscrepancyItem) => {
    setExpandedId(item.eventId);
    setFocus({
      eventId: item.eventId,
      marketClass: item.marketClass,
      marketKey: item.marketKey,
      playerName: item.playerName ?? null,
    });
    // Scroll after the expand has had a chance to render.
    requestAnimationFrame(() => {
      const el = rowRefs.current.get(item.eventId);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, []);

  return (
    <div className="flex flex-col gap-4" data-testid="weekly-view">
      <WeeklyStatus
        board={board}
        loading={loading}
        canRefresh={canRefresh}
        refreshing={refreshing}
        refreshError={refreshError}
        onRefresh={onRefresh}
      />

      {/* Top-10 discrepancies — collapsed by default, above the game board. */}
      <DiscrepancyPanel onNavigate={handleNavigate} />

      {renderBody()}
    </div>
  );

  function renderBody() {
    // Initial load, nothing yet.
    if (loading && !board) {
      return (
        <div className="p-10 text-center text-sm text-muted-foreground" data-testid="weekly-loading">
          Loading this week's games…
        </div>
      );
    }

    // Hard fetch error with no cached board to show.
    if (!board && error) {
      return (
        <EmptyState
          title="Odds board unavailable"
          message="We couldn't reach the sportsbook feed. It'll reconnect automatically."
          testId="weekly-error"
        />
      );
    }

    if (hasEvents(board)) {
      return (
        <div className="flex flex-col gap-2" data-testid="weekly-games">
          {board!.events.map((event) => (
            <GameRow
              key={event.eventId}
              event={event}
              expanded={expandedId === event.eventId}
              responseUpdated={board?.lastSuccessfulUpdate ?? null}
              focus={
                focus && focus.eventId === event.eventId ? focus : null
              }
              registerRef={registerRow}
              onToggle={() => {
                setExpandedId((cur) =>
                  cur === event.eventId ? null : event.eventId,
                );
                // Manual toggling clears any discrepancy-driven highlight.
                setFocus(null);
              }}
            />
          ))}
        </div>
      );
    }

    // No games — off-week / preseason / week transition / not-yet-posted.
    // Use the board's own honest messaging.
    const label = board?.weekLabel;
    const note = board?.statusNote;
    return (
      <EmptyState
        title={label ? `${label}: no games posted` : "No games this week"}
        message={
          note ||
          "There are no games on the board right now. Upcoming games will appear here once the sportsbooks post them."
        }
        testId="weekly-no-games"
      />
    );
  }
}

function EmptyState({
  title,
  message,
  testId,
}: {
  title: string;
  message: string;
  testId: string;
}) {
  return (
    <div
      className="flex flex-col items-center gap-2 rounded-lg border border-border/50 bg-card px-6 py-12 text-center"
      data-testid={testId}
    >
      <CalendarX className="h-8 w-8 text-muted-foreground/50" />
      <div className="text-sm font-bold text-foreground">{title}</div>
      <p className="max-w-md text-xs text-muted-foreground">{message}</p>
    </div>
  );
}
