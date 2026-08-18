// THIS WEEK view — a sportsbook odds board (NOT the fantasy player browser).
// Compact status indicator + collapsible games list. Handles every empty/error
// state honestly; never renders empty tables of zeros.
import { useState } from "react";
import { CalendarX } from "lucide-react";
import type { WeeklyBoard } from "@/lib/weekly/weeklyModels";
import { hasEvents } from "@/lib/weekly/weeklyModels";
import { WeeklyStatus } from "./WeeklyStatus";
import { GameRow } from "./GameRow";

export function WeeklyView({
  board,
  loading,
  error,
}: {
  board: WeeklyBoard | null;
  loading: boolean;
  error: string | null;
}) {
  // Only one game expanded at a time keeps the board scannable and limits
  // concurrent props fetches.
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-4" data-testid="weekly-view">
      <WeeklyStatus board={board} loading={loading} />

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
              onToggle={() =>
                setExpandedId((cur) =>
                  cur === event.eventId ? null : event.eventId,
                )
              }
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
