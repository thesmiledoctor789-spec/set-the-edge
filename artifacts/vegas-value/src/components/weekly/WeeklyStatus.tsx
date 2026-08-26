// Compact "LIVE MARKET DATA" status indicator for the THIS WEEK tab. Separate
// from the season-long market-data strip. Only labels data "Live" when
// status === "live"; every other state (stale/rate_limited/budget/unavailable/error)
// is rendered honestly with the backend statusNote.
import { AlertTriangle, Check, Minus, Radio, RefreshCw } from "lucide-react";
import {
  BOOK_LABELS,
  WEEKLY_BOOKS,
  type BookKey,
  type WeeklyBoard,
} from "@/lib/weekly/weeklyModels";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const STATUS_META: Record<
  WeeklyBoard["status"],
  { label: string; live: boolean; tone: "live" | "warn" | "bad" }
> = {
  live: { label: "Live Market Data", live: true, tone: "live" },
  stale: { label: "Stale Market Data", live: false, tone: "warn" },
  rate_limited: { label: "Rate Limited", live: false, tone: "warn" },
  budget_exhausted: {
    label: "Monthly Update Limit Reached",
    live: false,
    tone: "warn",
  },
  unavailable: { label: "Market Data Unavailable", live: false, tone: "bad" },
  error: { label: "Market Data Error", live: false, tone: "bad" },
};

export function WeeklyStatus({
  board,
  loading,
  canRefresh = false,
  refreshing = false,
  refreshError = null,
  onRefresh,
}: {
  board: WeeklyBoard | null;
  loading?: boolean;
  canRefresh?: boolean;
  refreshing?: boolean;
  refreshError?: string | null;
  onRefresh?: () => void;
}) {
  const meta = board ? STATUS_META[board.status] : null;
  const byKey = new Map(
    (board?.books ?? []).map((b) => [String(b.key).toLowerCase(), b]),
  );

  const totalMarkets = (board?.books ?? []).reduce(
    (sum, b) => sum + (b.marketCount || 0),
    0,
  );

  return (
    <div
      className="flex flex-col gap-2 rounded-md border border-border/60 bg-background/40 px-3 py-2"
      data-testid="weekly-status"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider",
            meta?.tone === "live"
              ? "text-emerald-400"
              : meta?.tone === "warn"
                ? "text-amber-300"
                : "text-muted-foreground",
          )}
          data-testid="weekly-status-label"
        >
          <Radio className="h-3.5 w-3.5" />
          {loading && !board
            ? "Loading market data…"
            : (meta?.label ?? "Market Data")}
        </span>

        {WEEKLY_BOOKS.map((key: BookKey) => {
          const b = byKey.get(key);
          const available = Boolean(b?.available);
          return (
            <span
              key={key}
              className="inline-flex items-center gap-1.5 whitespace-nowrap"
              data-testid={`weekly-book-${key}`}
            >
              {available ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              ) : (
                <Minus className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
              )}
              <span className="font-bold text-foreground">
                {BOOK_LABELS[key]}
              </span>
              {available ? (
                <span className="text-muted-foreground">
                  {b?.marketCount ?? 0} markets
                </span>
              ) : (
                <span className="italic text-muted-foreground/70">
                  Unavailable
                </span>
              )}
            </span>
          );
        })}

        {canRefresh && onRefresh ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={onRefresh}
            disabled={refreshing}
            data-testid="weekly-refresh"
          >
            <RefreshCw className={cn(refreshing && "animate-spin")} />
            {refreshing ? "Refreshing…" : "Refresh"}
          </Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground/80">
        <span data-testid="weekly-counts">
          {board?.eventCount ?? 0} games · {totalMarkets} markets
        </span>
        <span>·</span>
        <span>Updated {timeAgo(board?.lastSuccessfulUpdate)}</span>
        {board?.weekLabel ? (
          <>
            <span>·</span>
            <span className="font-bold text-foreground">{board.weekLabel}</span>
          </>
        ) : null}
      </div>

      {/* Honest non-live explanation. Never say "Live" here. */}
      {board && !meta?.live && (
        <div
          className={cn(
            "flex items-start gap-1.5 rounded-md border px-2 py-1 text-xs font-bold",
            meta?.tone === "warn"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
              : "border-destructive/40 bg-destructive/10 text-destructive",
          )}
          data-testid="weekly-status-note"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            {board.statusNote ||
              "Live sportsbook data is not currently available."}
            {board.status === "stale" && board.lastSuccessfulUpdate
              ? ` (last update ${timeAgo(board.lastSuccessfulUpdate)})`
              : ""}
          </span>
        </div>
      )}
      {refreshError ? (
        <div
          className="text-xs font-bold text-destructive"
          data-testid="weekly-refresh-error"
        >
          {refreshError}
        </div>
      ) : null}
    </div>
  );
}
