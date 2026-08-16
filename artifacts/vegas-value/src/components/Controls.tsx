// Header control bar: season (fixed 2026), scoring format, TE premium toggle,
// focus-platform selector (Yahoo disabled "Unavailable"), a market-data
// freshness indicator with an honest SEED/SAMPLE badge + stale warning, and an
// informational per-book "MARKET DATA" availability strip.
import { AlertTriangle, RefreshCw } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { PLATFORMS, type PlatformId } from "@/lib/market/marketModels";
import { scoringOptions, type ScoringOption } from "@/lib/scoring/league";
import type { PlayerPropsResponse } from "@/lib/props/propsModels";
import type { PropsStatusResponse } from "@/lib/props/statusModels";
import { BookStatusStrip } from "@/components/BookStatusStrip";
import { isOlderThan, timeAgo } from "@/lib/format";

export interface ControlsProps {
  scoring: ScoringOption;
  onScoringChange: (s: ScoringOption) => void;
  tePremium: boolean;
  onTePremiumChange: (v: boolean) => void;
  focusPlatform: PlatformId;
  onFocusPlatformChange: (p: PlatformId) => void;
  props: PlayerPropsResponse | null;
  usingFixture: boolean;
  onRefresh: () => void;
  refreshing: boolean;
  /** Sportsbook availability (informational MARKET DATA strip). */
  bookStatus: PropsStatusResponse | null;
  bookStatusLoading: boolean;
}

export function Controls({
  scoring,
  onScoringChange,
  tePremium,
  onTePremiumChange,
  focusPlatform,
  onFocusPlatformChange,
  props,
  usingFixture,
  onRefresh,
  refreshing,
  bookStatus,
  bookStatusLoading,
}: ControlsProps) {
  const isSeed = usingFixture || props?.sourceMode === "seed";
  // "Updated X ago" and staleness both use the response's TOP-LEVEL
  // lastUpdated (the feed's fetched_at), never per-book line timestamps.
  // Seed/sample data is never flagged as stale — a fixed sample date going
  // "stale" is meaningless and reads as a broken feed.
  const stale =
    !isSeed &&
    props?.lastUpdated != null &&
    isOlderThan(props.lastUpdated, props.staleAfterHours ?? 36);

  return (
    <div className="flex flex-col gap-3 border-b border-border/50 bg-background/60 px-4 py-3 sm:px-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Season
          </span>
          <span className="rounded-md border border-border/60 px-2 py-1 text-sm font-bold">
            2026
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Scoring
          </span>
          <Select
            value={scoring}
            onValueChange={(v) => onScoringChange(v as ScoringOption)}
          >
            <SelectTrigger className="h-9 w-[130px]" data-testid="scoring-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scoringOptions.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <label className="flex items-center gap-2">
          <Switch
            checked={tePremium}
            onCheckedChange={onTePremiumChange}
            data-testid="te-premium-toggle"
          />
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            TE Premium
          </span>
        </label>

        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Focus
          </span>
          <Select
            value={focusPlatform}
            onValueChange={(v) => onFocusPlatformChange(v as PlatformId)}
          >
            <SelectTrigger className="h-9 w-[140px]" data-testid="platform-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PLATFORMS.map((p) => (
                <SelectItem key={p.id} value={p.id} disabled={!p.available}>
                  {p.label}
                  {!p.available && " (Unavailable)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Button
          variant="secondary"
          size="sm"
          className="ml-auto font-bold"
          onClick={onRefresh}
          disabled={refreshing}
          data-testid="refresh-button"
        >
          <RefreshCw
            className={`mr-1.5 h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
          Refresh
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">
          Market data updated{" "}
          <span className="font-bold text-foreground">
            {timeAgo(props?.lastUpdated)}
          </span>
        </span>
        {isSeed && (
          <span className="inline-flex items-center rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-bold uppercase tracking-wide text-primary">
            Sample lines — live sportsbook feed pending
          </span>
        )}
        {stale && (
          <span className="inline-flex items-center gap-1 rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 font-bold uppercase tracking-wide text-destructive">
            <AlertTriangle className="h-3 w-3" />
            Stale — older than {props?.staleAfterHours}h
          </span>
        )}
      </div>

      <BookStatusStrip status={bookStatus} loading={bookStatusLoading} />
    </div>
  );
}
