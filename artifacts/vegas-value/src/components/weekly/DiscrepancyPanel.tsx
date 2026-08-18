// Collapsible "Top 10 Market Discrepancies" panel for the THIS WEEK view.
// COLLAPSED BY DEFAULT — the game board is the primary experience. On first
// expand it lazily fetches GET /api/weekly-odds/discrepancies; it refetches when
// filters change and polls on the weekly cadence only while expanded. Every
// empty/error/stale state is rendered honestly (mirrors WeeklyStatus patterns);
// missing books are absent, never zeros. Neutral language only.
import { useMemo, useState } from "react";
import { AlertTriangle, BarChart3, ChevronDown, ChevronRight } from "lucide-react";
import { useDiscrepancies } from "@/hooks/useDiscrepancies";
import {
  DEFAULT_DISCREPANCY_FILTERS,
  hasDiscrepancies,
  type DiscrepancyFilters as Filters,
  type DiscrepancyItem,
} from "@/lib/weekly/discrepancyModels";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DiscrepancyCard } from "./DiscrepancyCard";
import { DiscrepancyFilters } from "./DiscrepancyFilters";

export function DiscrepancyPanel({
  onNavigate,
}: {
  /** Called when a card is clicked; scrolls to + expands the game on the board. */
  onNavigate: (item: DiscrepancyItem) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [filters, setFilters] = useState<Filters>(DEFAULT_DISCREPANCY_FILTERS);

  // Lazy: the hook only fetches while expanded.
  const { data, loading, error } = useDiscrepancies(expanded, filters);

  const items = useMemo(() => data?.items ?? [], [data]);
  const anyStale = useMemo(
    () => items.some((i) => i.staleWarning),
    [items],
  );

  return (
    <section
      className="overflow-hidden rounded-lg border border-border/60 bg-card"
      data-testid="discrepancy-panel"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-3 px-3 py-3 text-left transition-colors hover:bg-secondary/40"
        data-testid="discrepancy-toggle"
      >
        {expanded ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <BarChart3 className="h-4 w-4 shrink-0 text-primary" />
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-extrabold tracking-tight text-foreground">
            Top 10 Market Discrepancies
          </span>
          <span className="text-xs text-muted-foreground">
            Where sportsbooks disagree most across this week's board.
          </span>
        </span>
        {!expanded && (
          <span className="ml-auto text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">
            Tap to expand
          </span>
        )}
      </button>

      {expanded && (
        <div
          className="flex flex-col gap-3 border-t border-border/40 bg-background/30 px-3 py-3"
          data-testid="discrepancy-body"
        >
          <DiscrepancyFilters filters={filters} onChange={setFilters} />

          {/* Freshness / last-updated line — never present stale as current. */}
          {data && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground/80">
              <span data-testid="discrepancy-meta">
                {items.length} ranked · updated {timeAgo(data.lastSuccessfulUpdate)}
              </span>
              {data.weekLabel && (
                <>
                  <span>·</span>
                  <span className="font-bold text-foreground">
                    {data.weekLabel}
                  </span>
                </>
              )}
            </div>
          )}

          {anyStale && (
            <div
              className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs font-bold text-amber-300"
              data-testid="discrepancy-stale-note"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                Some markets have books with differing update times — flagged
                items compare data captured at different moments.
              </span>
            </div>
          )}

          {renderBody()}
        </div>
      )}
    </section>
  );

  function renderBody() {
    if (loading && !data) {
      return (
        <div
          className="py-8 text-center text-sm text-muted-foreground"
          data-testid="discrepancy-loading"
        >
          Loading market discrepancies…
        </div>
      );
    }

    if (!data && error) {
      return (
        <EmptyState
          testId="discrepancy-error"
          title="Discrepancies unavailable"
          message="We couldn't reach the discrepancy feed. It'll reconnect automatically."
        />
      );
    }

    // Non-live board status surfaced honestly.
    const note = data?.statusNote;
    if (data && data.status !== "live" && !hasDiscrepancies(data)) {
      return (
        <EmptyState
          testId="discrepancy-status"
          title={data.weekLabel ? `${data.weekLabel}: no ranked discrepancies` : "No ranked discrepancies"}
          message={
            note ||
            "Live market data isn't currently available, so nothing can be ranked yet."
          }
        />
      );
    }

    if (!hasDiscrepancies(data)) {
      return (
        <EmptyState
          testId="discrepancy-empty"
          title="No discrepancies match these filters"
          message="Only markets with two or more sportsbooks are ranked. Try widening the filters — some options (like bet365) may have no data this week."
        />
      );
    }

    return (
      <div className="flex flex-col gap-2" data-testid="discrepancy-list">
        {items.map((item) => (
          <DiscrepancyCard key={item.id} item={item} onNavigate={onNavigate} />
        ))}
      </div>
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
      className={cn(
        "flex flex-col items-center gap-2 rounded-lg border border-border/50 bg-card px-6 py-10 text-center",
      )}
      data-testid={testId}
    >
      <div className="text-sm font-bold text-foreground">{title}</div>
      <p className="max-w-md text-xs text-muted-foreground">{message}</p>
    </div>
  );
}
