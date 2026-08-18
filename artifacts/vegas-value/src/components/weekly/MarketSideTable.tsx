// Compact multi-book comparison for a single market side. Renders the four
// books in fixed order with LINE + ODDS columns. A missing book (absent from
// the side's books[] array) renders "—/Unavailable" — never a fabricated zero.
// The best book (backend-provided, else FE-computed) is highlighted subtly.
import {
  BOOK_LABELS,
  WEEKLY_BOOKS,
  type BookKey,
  type MarketSide,
} from "@/lib/weekly/weeklyModels";
import {
  bestBookForSide,
  formatLine,
  formatOdds,
  type SideKind,
} from "@/lib/weekly/bestLine";
import { cn } from "@/lib/utils";

export function MarketSideTable({
  side,
  kind,
  showLine = true,
  signedLine = false,
  label,
  testId,
}: {
  side: MarketSide;
  kind: SideKind;
  /** Show the LINE column (false for moneyline). */
  showLine?: boolean;
  /** Render the line with an explicit + sign (spreads). */
  signedLine?: boolean;
  /** Row label (e.g. "CIN", "Over"). */
  label: string;
  testId?: string;
}) {
  const byBook = new Map(
    (side.books ?? []).map((b) => [String(b.book).toLowerCase(), b]),
  );
  // Prefer the backend best; fall back to FE computation for verification.
  const best =
    side.bestBook != null
      ? String(side.bestBook).toLowerCase()
      : (bestBookForSide(kind, side.books ?? []) ?? "");

  return (
    <div className="min-w-0" data-testid={testId}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="truncate text-xs font-bold text-foreground">
          {label}
        </span>
      </div>
      <div className="flex flex-col gap-0.5">
        {WEEKLY_BOOKS.map((key: BookKey) => {
          const price = byBook.get(key);
          const isBest = price != null && key === best;
          return (
            <div
              key={key}
              className={cn(
                "grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded px-1.5 py-0.5 text-xs",
                isBest && "bg-primary/15 ring-1 ring-primary/40",
              )}
              data-testid={`book-cell-${key}`}
            >
              <span
                className={cn(
                  "truncate text-muted-foreground",
                  isBest && "font-bold text-primary",
                )}
              >
                {BOOK_LABELS[key]}
              </span>
              {price ? (
                <>
                  {showLine ? (
                    <span className="text-right font-mono tabular-nums text-foreground">
                      {formatLine(price.line, { signed: signedLine })}
                    </span>
                  ) : (
                    <span />
                  )}
                  <span className="text-right font-mono tabular-nums text-foreground">
                    {formatOdds(price.odds)}
                  </span>
                </>
              ) : (
                <span className="col-span-2 text-right italic text-muted-foreground/60">
                  Unavailable
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
