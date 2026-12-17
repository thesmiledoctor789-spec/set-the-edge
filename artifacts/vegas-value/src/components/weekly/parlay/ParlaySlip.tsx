// The Parlay Slip. HIDDEN when empty. After the first add, a compact floating
// "Parlay (N)" indicator appears; expanding opens a right-side docked panel on
// desktop and a bottom drawer on mobile (<768px). Renders the legs, per-book
// combined-price comparison, best-available-price callout, "different line"
// notes, a wager calculator, an SGP banner + disclaimer, and a freshness note.
// ALL pricing comes from the pure ParlayEngine — no math in this component.
// Neutral language only.
import { useMemo, useState } from "react";
import { AlertTriangle, Info, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useParlay } from "@/hooks/useParlay";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  computeWager,
  priceParlay,
  type BookQuote,
  type LegState,
  type PricedParlay,
} from "@/lib/weekly/parlay/parlayEngine";
import { formatAmerican } from "@/lib/weekly/parlay/odds";
import {
  BOOK_LABELS,
  type BookKey,
  type WeeklyBoard,
} from "@/lib/weekly/weeklyModels";
import type { ParlayLeg } from "@/lib/weekly/parlay/parlayModels";
import { SGP_DISCLAIMER } from "@/lib/weekly/parlay/parlayModels";
import type { DirectQuoteMap } from "@/lib/weekly/parlay/parlayModels";
import { formatLine } from "@/lib/weekly/bestLine";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

function bookLabel(book: string): string {
  return BOOK_LABELS[book as BookKey] ?? book;
}

export function ParlaySlip({
  board,
  directQuotes,
}: {
  /** Current board for stale/line-change/different-line detection. */
  board?: WeeklyBoard | null;
  /** Injected direct sportsbook quotes (authoritative when present). */
  directQuotes?: DirectQuoteMap;
}) {
  const { legs, removeLeg, clear, propSnapshots } = useParlay();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const [wager, setWager] = useState(10);

  const hasSnapshots = Object.keys(propSnapshots).length > 0;
  const priced = useMemo<PricedParlay>(
    () =>
      priceParlay(legs, {
        board,
        directQuotes,
        propSnapshots,
        freshnessThresholdHours: board || hasSnapshots ? 6 : null,
      }),
    [legs, board, directQuotes, propSnapshots, hasSnapshots],
  );

  const singleLeg = legs.length === 1;

  const bestAmerican = priced.bestBook?.americanOdds ?? null;
  const wagerResult = useMemo(
    () => computeWager(bestAmerican, wager),
    [bestAmerican, wager],
  );

  const legStateById = useMemo(() => {
    const m = new Map<string, LegState>();
    for (const s of priced.legStates) m.set(s.legId, s);
    return m;
  }, [priced.legStates]);

  // HIDDEN entirely when empty.
  if (legs.length === 0) return null;

  // A single leg is a selection, not a parlay. The SGP banner never shows below
  // 2 legs (isSameGame is false), and the labels avoid the word "parlay".
  const basisLabel =
    priced.basis === "direct"
      ? "Sportsbook price"
      : singleLeg
        ? "Selection price"
        : priced.sameGame
          ? "Estimated SGP price"
          : "Calculated parlay price";

  // Collapsed → compact floating indicator.
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Open ${singleLeg ? "selection" : "parlay"} slip, ${legs.length} ${legs.length === 1 ? "leg" : "legs"}`}
        // Docked bottom-LEFT so it never overlaps the bottom-right Feedback
        // button; on mobile it sits above the bottom safe-area.
        className="fixed bottom-4 left-4 z-50 inline-flex items-center gap-2 rounded-full border border-primary/50 bg-primary px-4 py-2.5 text-sm font-extrabold text-primary-foreground shadow-lg transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        data-testid="parlay-indicator"
      >
        {singleLeg ? "Selection" : "Parlay"} ({legs.length})
      </button>
    );
  }

  const panelClass = isMobile
    ? "fixed inset-x-0 bottom-0 z-50 max-h-[85vh] rounded-t-2xl border-t"
    : "fixed right-0 top-0 z-50 h-full w-[380px] max-w-[92vw] border-l";

  return (
    <>
      {/* Scrim */}
      <div
        className="fixed inset-0 z-40 bg-black/40"
        onClick={() => setOpen(false)}
        data-testid="parlay-scrim"
      />
      <aside
        className={cn(
          "flex flex-col overflow-hidden border-border/60 bg-card shadow-2xl",
          panelClass,
        )}
        data-testid="parlay-slip"
        data-layout={isMobile ? "mobile" : "desktop"}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border/50 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-extrabold uppercase tracking-wider">
              {singleLeg ? "Selection" : "Parlay"}
            </span>
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-bold text-primary">
              {legs.length} {legs.length === 1 ? "leg" : "legs"}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 gap-1 text-xs font-bold text-muted-foreground"
              onClick={clear}
              data-testid="parlay-clear"
            >
              <Trash2 className="h-3.5 w-3.5" /> Clear All
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0"
              onClick={() => setOpen(false)}
              aria-label="Close parlay slip"
              data-testid="parlay-close"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {/* SGP banner */}
          {priced.sameGame && (
            <div
              className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
              data-testid="parlay-sgp-banner"
            >
              <div className="mb-1 flex items-center gap-1.5 font-extrabold uppercase tracking-wider text-amber-300">
                <Info className="h-3.5 w-3.5" /> Same-Game Parlay
              </div>
              <p className="text-amber-200/90" data-testid="parlay-sgp-disclaimer">
                {SGP_DISCLAIMER}
              </p>
            </div>
          )}

          {/* Legs */}
          <div className="flex flex-col gap-2" data-testid="parlay-legs">
            {legs.map((leg) => (
              <LegRow
                key={leg.id}
                leg={leg}
                state={legStateById.get(leg.id)}
                onRemove={() => removeLeg(leg.id)}
              />
            ))}
          </div>

          {/* Per-book comparison */}
          <div className="mt-4">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              {basisLabel} by sportsbook
            </div>
            <div className="flex flex-col gap-1" data-testid="parlay-book-comparison">
              {priced.quotes.map((q) => (
                <BookQuoteRow
                  key={q.book}
                  quote={q}
                  isBest={priced.bestBook?.book === q.book}
                />
              ))}
            </div>
          </div>

          {/* Best available price */}
          {priced.bestBook && (
            <div
              className="mt-3 rounded-md border border-primary/40 bg-primary/10 px-3 py-2"
              data-testid="parlay-best-price"
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-primary/80">
                Best available price
              </div>
              <div className="text-sm font-extrabold text-primary">
                {bookLabel(priced.bestBook.book)}{" "}
                {formatAmerican(priced.bestBook.americanOdds)}
              </div>
            </div>
          )}

          {/* Different-line notes */}
          {priced.differentLineNotes.length > 0 && (
            <div className="mt-3" data-testid="parlay-different-lines">
              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Different lines available
              </div>
              <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                {priced.differentLineNotes.map((n, i) => (
                  <li key={`${n.legId}-${n.book}-${i}`}>
                    {bookLabel(n.book)} offers a different line:{" "}
                    {formatLine(n.line)} {formatAmerican(n.odds)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Wager calculator */}
          <div className="mt-4 rounded-md border border-border/50 bg-background/40 px-3 py-2">
            <div className="mb-2 flex items-center justify-between gap-2">
              <label
                htmlFor="parlay-wager"
                className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
              >
                Wager
              </label>
              <div className="flex items-center gap-1">
                <span className="text-sm font-bold text-muted-foreground">$</span>
                <Input
                  id="parlay-wager"
                  type="number"
                  min={0}
                  value={wager}
                  onChange={(e) => setWager(Number(e.target.value) || 0)}
                  className="h-7 w-24 text-right text-sm"
                  data-testid="parlay-wager-input"
                />
              </div>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Potential Profit</span>
              <span className="font-mono font-bold tabular-nums" data-testid="parlay-profit">
                {wagerResult.profit == null
                  ? "-"
                  : `$${wagerResult.profit.toFixed(2)}`}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Potential Payout</span>
              <span className="font-mono font-bold tabular-nums" data-testid="parlay-payout">
                {wagerResult.payout == null
                  ? "-"
                  : `$${wagerResult.payout.toFixed(2)}`}
              </span>
            </div>
          </div>

          {/* Freshness note */}
          <p
            className="mt-3 text-[11px] text-muted-foreground/80"
            data-testid="parlay-freshness"
          >
            Prices are a snapshot; updated {timeAgo(board?.lastSuccessfulUpdate)}.
            {priced.hasWarnings
              ? " Some legs have changed or aged. Review the flags above before betting."
              : ""}
          </p>
        </div>
      </aside>
    </>
  );
}

function LegRow({
  leg,
  state,
  onRemove,
}: {
  leg: ParlayLeg;
  state?: LegState;
  onRemove: () => void;
}) {
  const title = leg.playerName
    ? `${leg.playerName} · ${leg.selectionLabel}`
    : leg.selectionLabel;
  return (
    <div
      className="flex items-start justify-between gap-2 rounded-md border border-border/50 bg-background/40 px-2.5 py-2"
      data-testid={`parlay-leg-${leg.id}`}
    >
      <div className="min-w-0">
        <div className="truncate text-sm font-bold text-foreground">{title}</div>
        <div className="truncate text-xs text-muted-foreground">
          {leg.marketLabel} · {leg.eventLabel}
        </div>
        <div className="mt-0.5 text-xs">
          <span className="font-bold text-foreground">{bookLabel(leg.book)}</span>{" "}
          {leg.line != null && (
            <span className="font-mono text-muted-foreground">
              {formatLine(leg.line)}{" "}
            </span>
          )}
          <span className="font-mono text-foreground">
            {formatAmerican(leg.odds)}
          </span>
        </div>
        {state && state.status !== "ok" && (
          <LegBadge state={state} />
        )}
      </div>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 w-6 shrink-0 p-0 text-muted-foreground hover:text-destructive"
        onClick={onRemove}
        aria-label="Remove leg"
        data-testid={`parlay-remove-${leg.id}`}
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

function LegBadge({ state }: { state: LegState }) {
  const text =
    state.status === "unavailable"
      ? "Market no longer available"
      : state.status === "line_changed"
        ? `Line changed${state.currentLine != null ? `. Now ${formatLine(state.currentLine)} ${formatAmerican(state.currentOdds ?? null)}` : ""}`
        : state.status === "stale"
          ? `Line updated ${state.ageMinutes ?? "?"} min ago`
          : state.status === "unverified"
            ? "Unverified since added. Reopen this game to refresh"
            : "";
  if (!text) return null;
  return (
    <div
      className="mt-1 inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-300"
      data-testid={`parlay-leg-warning-${state.legId}`}
    >
      <AlertTriangle className="h-3 w-3" />
      {text}
    </div>
  );
}

function BookQuoteRow({
  quote,
  isBest,
}: {
  quote: BookQuote;
  isBest: boolean;
}) {
  const right =
    quote.status === "priced"
      ? formatAmerican(quote.americanOdds)
      : quote.status === "missing_leg"
        ? `Missing ${quote.missingLegs} ${quote.missingLegs === 1 ? "leg" : "legs"}`
        : "Unavailable";
  return (
    <div
      className={cn(
        "flex items-center justify-between rounded px-2 py-1 text-sm",
        isBest && "bg-primary/15 ring-1 ring-primary/40",
      )}
      data-testid={`parlay-quote-${quote.book}`}
    >
      <span className={cn("font-bold", isBest ? "text-primary" : "text-foreground")}>
        {bookLabel(quote.book)}
      </span>
      <span
        className={cn(
          "font-mono tabular-nums",
          quote.status === "priced"
            ? isBest
              ? "font-extrabold text-primary"
              : "text-foreground"
            : "text-xs italic text-muted-foreground",
        )}
      >
        {right}
      </span>
    </div>
  );
}
