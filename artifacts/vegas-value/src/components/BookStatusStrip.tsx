// "MARKET DATA" strip — INFORMATIONAL season-long source display. Shows each of
// the four books (BetMGM, DraftKings, bet365, FanDuel) under a "SEASON LONG"
// framing with its data source:
//   - BettingPros            → seasonSource === "bettingpros" (an aggregator /
//                              data source, NEVER presented as a sportsbook)
//   - {provider} • Live      → seasonSource === "sportsgameodds" / live feed
//   - Workbook               → seasonSource === "workbook"
//   - Unavailable            → null/undefined (e.g. FanDuel — never fabricated)
// When BettingPros or a live source is active, a neutral season-long-source
// line is shown (no scary banner). Only when NO book has a bettingpros/live
// source do we fall back to the prior availability-based behavior and the amber
// workbook-fallback banner. This never affects projections/rankings/ADP/Draft
// Profile.
import { AlertTriangle, Check, Minus } from "lucide-react";
import {
  DISPLAY_BOOKS,
  hasActiveSeasonSource,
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

type ResolvedBook = BookStatus & { title: string };

/** Merge the response's per-book lines onto the fixed four-book display list. */
function resolveBooks(status: PropsStatusResponse | null): ResolvedBook[] {
  const byKey = new Map(
    (status?.books ?? []).map((b) => [b.key.toLowerCase(), b]),
  );
  return DISPLAY_BOOKS.map(({ key, title }) => {
    const found = byKey.get(key);
    if (found) return { ...found, title: found.title || title };
    // Omitted from the response → render as Unavailable, not missing.
    return { key, title, available: false } satisfies ResolvedBook;
  });
}

/**
 * The season-long source label for a book, or null when the response carries
 * no season-source field at all (legacy → caller renders availability instead).
 */
function seasonSourceLabel(
  book: ResolvedBook,
  providerName: string | null | undefined,
): string | null {
  // Legacy responses omit seasonSource entirely → no season-source label.
  if (book.seasonSource === undefined) return null;
  switch (book.seasonSource) {
    case "bettingpros":
      return "BettingPros";
    case "sportsgameodds":
      return `${providerName || "SportsGameOdds"} • Live`;
    case "workbook":
      return "Workbook";
    default:
      return "Unavailable"; // null (or any unmapped value)
  }
}

function BookRow({
  book,
  providerName,
}: {
  book: ResolvedBook;
  providerName: string | null | undefined;
}) {
  const sourceLabel = seasonSourceLabel(book, providerName);

  // Season-source mode: render the explicit source label.
  if (sourceLabel !== null) {
    const isLive =
      book.seasonSource === "sportsgameodds" || book.seasonSourceIsLive === true;
    const hasSource = sourceLabel !== "Unavailable";
    return (
      <div
        className="flex items-center gap-2 whitespace-nowrap"
        data-testid={`book-status-${book.key}`}
      >
        {hasSource ? (
          <Check
            className={cn(
              "h-3.5 w-3.5 shrink-0",
              isLive ? "text-emerald-400" : "text-sky-400",
            )}
            aria-label="Available"
          />
        ) : (
          <Minus
            className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60"
            aria-label="Unavailable"
          />
        )}
        <span className="font-bold text-foreground">{book.title}</span>
        <span
          className={cn(
            hasSource ? "text-muted-foreground" : "italic text-muted-foreground/70",
          )}
          data-testid={`book-source-${book.key}`}
        >
          {sourceLabel}
        </span>
      </div>
    );
  }

  // Legacy mode: no season-source field — render prior availability behavior.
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
  const providerName = status?.providerName;
  // Prefer the season-source signal: when BettingPros or a live feed is active
  // we NEVER show the scary amber banner. Only when no book has a bettingpros/
  // live source do we consider the legacy workbook-fallback banner.
  const seasonActive = hasActiveSeasonSource(status);
  const showFallbackBanner = !seasonActive && isWorkbookFallback(status);

  // Most-recent per-book update, for the neutral season-long-source line.
  const latestUpdated = books
    .map((b) => b.lastUpdated)
    .filter((t): t is string => Boolean(t))
    .sort()
    .at(-1);

  return (
    <div
      className="flex flex-col gap-2 rounded-md border border-border/60 bg-background/40 px-3 py-2"
      data-testid="market-data-strip"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Season Long
        </span>
        {loading && !status ? (
          <span className="text-muted-foreground">Checking sources…</span>
        ) : (
          books.map((b) => (
            <BookRow key={b.key} book={b} providerName={providerName} />
          ))
        )}
      </div>

      {/* Neutral season-long source line — shown when a bettingpros/live source
          is active. BettingPros is identified as the data source/aggregator,
          not as a sportsbook. */}
      {seasonActive && (
        <div
          className="text-[11px] text-muted-foreground/70"
          data-testid="season-source-line"
        >
          {status?.seasonSourceLabel || "Season-long source: BettingPros"}
          {latestUpdated ? ` · Updated ${timeAgo(latestUpdated)}` : ""}
        </div>
      )}

      {/* Legacy live-provider provenance line (no season-source fields). */}
      {!seasonActive && !showFallbackBanner && (
        <div className="text-[11px] text-muted-foreground/70">
          Source: live sportsbook season props via{" "}
          {providerName || "Live sportsbook feed"}
        </div>
      )}

      {showFallbackBanner && (
        <div
          className={cn(
            "flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1",
            "text-xs font-bold text-amber-300",
          )}
          data-testid="workbook-fallback-notice"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Workbook data - live sportsbook season props unavailable
            {status?.providerNote ? ` (${status.providerNote})` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
