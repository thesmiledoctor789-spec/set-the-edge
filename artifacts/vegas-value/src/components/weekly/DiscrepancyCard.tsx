// A single ranked market-discrepancy row. Neutral language ONLY — this surfaces
// where sportsbooks DIFFER; it never claims a bet is "good"/"value"/"a lock".
// Clicking the card navigates the board to the corresponding game + market.
// Missing books are simply absent — never rendered as a zero.
import { AlertTriangle, ArrowUpRight, Clock } from "lucide-react";
import { formatLine, formatOdds } from "@/lib/weekly/bestLine";
import {
  TYPE_LABELS,
  type DiscrepancyItem,
} from "@/lib/weekly/discrepancyModels";
import type { ParlayLegInput } from "@/lib/weekly/parlay/parlayModels";
import { AddToParlayButton } from "./parlay/AddToParlayButton";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Build a parlay leg from a discrepancy item's BEST available price — the EXACT
 * book + line shown, NEVER the consensus line.
 */
function discrepancyLeg(item: DiscrepancyItem): ParlayLegInput | null {
  const best = item.bestPrice;
  if (!best) return null;
  return {
    eventId: item.eventId,
    eventLabel: item.eventLabel,
    marketKey: item.marketKey,
    marketLabel: item.marketLabel,
    isPlayerProp: item.marketClass === "player_prop",
    providerPlayerId: item.providerPlayerId ?? null,
    playerName: item.playerName ?? null,
    selection: item.selection,
    selectionLabel: item.selectionLabel,
    line: best.line ?? null,
    odds: best.odds,
    book: best.book,
    lastUpdated: item.lastUpdated ?? null,
  };
}

/** Render a best/worst price reference as "FanDuel 80.5 -110" (line optional). */
function priceRefText(
  ref: { book: string; line?: number | null; odds: number } | null | undefined,
): string {
  if (!ref) return "—";
  const linePart =
    ref.line == null || Number.isNaN(ref.line) ? "" : `${formatLine(ref.line)} `;
  return `${ref.book} ${linePart}${formatOdds(ref.odds)}`.replace(/\s+/g, " ").trim();
}

export function DiscrepancyCard({
  item,
  onNavigate,
}: {
  item: DiscrepancyItem;
  onNavigate: (item: DiscrepancyItem) => void;
}) {
  const title = item.playerName || item.eventLabel;
  const range = item.lineRange;
  const score = Math.round(item.normalizedScore ?? 0);
  const leg = discrepancyLeg(item);

  return (
    // A div (not a <button>) so the nested "Add to Parlay" button is valid HTML.
    <div
      role="button"
      tabIndex={0}
      onClick={() => onNavigate(item)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onNavigate(item);
        }
      }}
      className={cn(
        "group flex w-full cursor-pointer flex-col gap-2 rounded-lg border border-border/60 bg-card p-3 text-left transition-colors hover:border-primary/50 hover:bg-secondary/30",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      )}
      data-testid={`discrepancy-card-${item.id}`}
      data-event-id={item.eventId}
      data-market-key={item.marketKey}
    >
      {/* Header: player/game · market — selection · score */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-extrabold tracking-tight text-foreground">
              {title}
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span className="font-bold text-foreground/90">
              {item.marketLabel}
            </span>
            <span>·</span>
            <span className="font-bold uppercase tracking-wide">
              {item.selectionLabel}
            </span>
            {item.playerName && (
              <>
                <span>·</span>
                <span className="truncate">{item.eventLabel}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-end gap-1">
          <span
            className="rounded-md bg-primary/15 px-2 py-0.5 text-sm font-extrabold tabular-nums text-primary ring-1 ring-primary/30"
            data-testid={`discrepancy-score-${item.id}`}
            title="Market difference score (0–100)"
          >
            {score}
          </span>
          <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/80">
            {TYPE_LABELS[item.discrepancyType] ?? "Market difference"}
          </span>
        </div>
      </div>

      {/* Stale warning — never present a stale book as current. */}
      {item.staleWarning && (
        <div
          className="flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-bold text-amber-300"
          data-testid={`discrepancy-stale-${item.id}`}
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>Book timestamps differ. Compare with caution.</span>
        </div>
      )}

      {/* Consensus + range */}
      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <Stat label="Consensus">
          {item.consensusLine == null ? "—" : formatLine(item.consensusLine)}
        </Stat>
        <Stat label="Range">
          {range
            ? `${formatLine(range.low)}–${formatLine(range.high)} · Δ${formatLine(range.spread)}`
            : "—"}
        </Stat>
        <Stat label="Highest line">
          {item.highestLineBook ?? "—"}
        </Stat>
        <Stat label="Lowest line">
          {item.lowestLineBook ?? "—"}
        </Stat>
      </div>

      {/* Best / worst price */}
      <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
        <Stat label="Best available price">
          <div className="flex items-center gap-2">
            <span data-testid={`discrepancy-bestprice-${item.id}`}>
              {priceRefText(item.bestPrice)}
            </span>
            {leg && (
              <AddToParlayButton
                leg={leg}
                size="label"
                testId={`discrepancy-add-parlay-${item.id}`}
              />
            )}
          </div>
        </Stat>
        <Stat label="Worst available price">
          <span data-testid={`discrepancy-worstprice-${item.id}`}>
            {priceRefText(item.worstPrice)}
          </span>
        </Stat>
      </div>

      {/* Footer: books + last updated */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground/80">
        <span data-testid={`discrepancy-bookcount-${item.id}`}>
          {item.bookCount} {item.bookCount === 1 ? "book" : "books"}
        </span>
        <span>·</span>
        <span className="inline-flex items-center gap-1">
          <Clock className="h-3 w-3" />
          Updated {timeAgo(item.lastUpdated)}
        </span>
      </div>
    </div>
  );
}

function Stat({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">
        {label}
      </div>
      <div className="truncate font-mono tabular-nums text-foreground">
        {children}
      </div>
    </div>
  );
}
