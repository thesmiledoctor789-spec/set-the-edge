// "MARKET DATA" strip — INFORMATIONAL sportsbook availability. Shows each of
// the four books (BetMGM, DraftKings, bet365, FanDuel) with an available /
// unavailable state, live player-market count, last update ("Updated 2h ago"),
// and data source. When no book is live (or the provider is unavailable) it
// prominently shows the workbook-fallback notice so we never imply live
// sportsbook data when there isn't any. This never affects
// projections/rankings/ADP/Draft Profile.
import { AlertTriangle, Check, Minus } from "lucide-react";
import {
  DISPLAY_BOOKS,
  isWorkbookFallback,
  type BookStatus,
  type PropsStatusResponse,
} from "@/lib/props/statusModels";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface BookStatusStripProps {
  status: PropsStatusResponse | null;
  loading?: boolean;
}

/** Merge the response's per-book lines onto the fixed four-book display list. */
function resolveBooks(status: PropsStatusResponse | null): (BookStatus & {
  title: string;
})[] {
  const byKey = new Map(
    (status?.books ?? []).map((b) => [b.key.toLowerCase(), b]),
  );
  return DISPLAY_BOOKS.map(({ key, title }) => {
    const found = byKey.get(key);
    if (found) return { ...found, title: found.title || title };
    // Omitted from the response → render as Unavailable, not missing.
    return { key, title, available: false } satisfies BookStatus & {
      title: string;
    };
  });
}

function BookRow({ book }: { book: BookStatus & { title: string } }) {
  const count = book.livePlayerCount;
  const hasCount = typeof count === "number" && Number.isFinite(count);
  return (
    <div
      className="flex items-center gap-2 whitespace-nowrap"
      data-testid={`book-status-${book.key}`}
    >
      {book.available ? (
        <Check
          className="h-3.5 w-3.5 shrink-0 text-emerald-400"
          aria-label="Available"
        />
      ) : (
        <Minus
          className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60"
          aria-label="Unavailable"
        />
      )}
      <span className="font-bold text-foreground">{book.title}</span>
      {book.available ? (
        <>
          <span className="text-muted-foreground" data-testid={`book-count-${book.key}`}>
            {hasCount ? `${count} players` : "live"}
          </span>
          <span className="text-muted-foreground/70">·</span>
          <span className="text-muted-foreground">
            Updated {timeAgo(book.lastUpdated)}
          </span>
        </>
      ) : (
        <span className="italic text-muted-foreground/70">
          {book.note || "No season props available"}
        </span>
      )}
    </div>
  );
}

export function BookStatusStrip({ status, loading }: BookStatusStripProps) {
  const books = resolveBooks(status);
  const fallback = isWorkbookFallback(status);

  return (
    <div
      className="flex flex-col gap-2 rounded-md border border-border/60 bg-background/40 px-3 py-2"
      data-testid="market-data-strip"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Market Data
        </span>
        {loading && !status ? (
          <span className="text-muted-foreground">Checking sportsbooks…</span>
        ) : (
          books.map((b) => <BookRow key={b.key} book={b} />)
        )}
      </div>

      {/* Source line — honest provenance for the counts above. Provider name
          comes from the API; falls back to a generic label when omitted. */}
      {!fallback && (
        <div className="text-[11px] text-muted-foreground/70">
          Source: live sportsbook season props via{" "}
          {status?.providerName || "Live sportsbook feed"}
        </div>
      )}

      {fallback && (
        <div
          className={cn(
            "flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1",
            "text-xs font-bold text-amber-300",
          )}
          data-testid="workbook-fallback-notice"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Workbook data — live sportsbook season props unavailable
            {status?.providerNote ? ` (${status.providerNote})` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
