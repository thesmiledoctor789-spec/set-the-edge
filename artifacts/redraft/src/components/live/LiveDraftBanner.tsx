// Live Draft banner — sync status, last-sync timestamp, event feed, manual
// reconnect / pause, and conflict resolution (never silent overwrite).
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
  Pause,
  Play,
  RefreshCw,
  Wifi,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import { openQuickPick } from "@/lib/draft/quickPickChannel";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type {
  AppliedPickSummary,
  LiveDraftSession,
} from "@/lib/live/liveDraftSync";
import type { SyncStatus } from "@/lib/live/liveDraftModels";

const STATUS_META: Record<
  SyncStatus,
  { label: string; dot: string; text: string }
> = {
  connected: { label: "Connected", dot: "bg-success", text: "text-success" },
  connecting: {
    label: "Connecting",
    dot: "bg-primary animate-pulse",
    text: "text-primary",
  },
  reconnecting: {
    label: "Reconnecting",
    dot: "bg-primary animate-pulse",
    text: "text-primary",
  },
  disconnected: {
    label: "Disconnected",
    dot: "bg-destructive",
    text: "text-destructive",
  },
};

function timeAgo(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  return `${Math.floor(s / 60)}m ago`;
}

/** Format a pick as round.pick with a zero-padded pick, e.g. 1.08. */
function pickLabel(overall: number, round: number, pickInRound: number): string {
  return `${round}.${String(pickInRound).padStart(2, "0")} (#${overall})`;
}

function overallToLabel(overall: number, size: number): string {
  const round = Math.floor((overall - 1) / size) + 1;
  const idx = (overall - 1) % size;
  const pickInRound = round % 2 === 1 ? idx + 1 : size - idx;
  return `${round}.${String(pickInRound).padStart(2, "0")}`;
}

function appliedLabel(p: AppliedPickSummary): string {
  return pickLabel(p.overallPick, p.round, p.pickInRound);
}

export function LiveDraftBanner({ session }: { session: LiveDraftSession }) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [showFeed, setShowFeed] = useState(false);
  // ESPN Quick Pick note dismissal — persisted for the session so it is not
  // re-shown after the user dismisses it. Keyed by provider so a different
  // provider connection this session still gets its own note.
  const espnNoteKey = `draftiqu.espnQuickPickNote.dismissed.${state.providerId}`;
  const [espnNoteDismissed, setEspnNoteDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(espnNoteKey) === "1";
    } catch {
      return false;
    }
  });
  const dismissEspnNote = () => {
    setEspnNoteDismissed(true);
    try {
      sessionStorage.setItem(espnNoteKey, "1");
    } catch {
      /* ignore */
    }
  };
  // Re-render every second so "Last synced Xs ago" ticks even without events.
  const [, setNow] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setNow((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  const meta = STATUS_META[state.status];
  const latest = state.feed[0];
  const hasConflict = state.conflicts.length > 0;
  const isEspn = state.providerId === "espn";
  const connectedNoData =
    state.status === "connected" &&
    state.providerPickCount === 0 &&
    !hasConflict;

  return (
    <div
      className="border-b border-border/50 bg-card/70 backdrop-blur"
      data-testid="live-banner"
    >
      <div className="flex items-center gap-3 px-4 py-2 flex-wrap">
        {state.status === "disconnected" ? (
          <WifiOff className="h-4 w-4 text-destructive shrink-0" />
        ) : (
          <Wifi className={cn("h-4 w-4 shrink-0", meta.text)} />
        )}
        <span className="flex items-center gap-1.5 text-sm font-bold">
          <span className={cn("h-2 w-2 rounded-full", meta.dot)} />
          <span data-testid="live-status">
            {state.status === "connected" && state.providerPickCount > 0
              ? "Syncing"
              : meta.label}
          </span>
          <span
            className="text-muted-foreground font-normal"
            data-testid="live-draft-kind"
          >
            · {state.draftKind}
          </span>
        </span>
        <span
          className="text-xs text-muted-foreground"
          data-testid="live-last-sync"
        >
          Last synced {timeAgo(state.lastSyncAt)}
        </span>

        {/* Draft position readout: latest / current / your pick. */}
        {state.leagueSize !== null && (
          <span className="flex items-center gap-2 text-xs flex-wrap">
            {state.latestAppliedPick && (
              <span data-testid="live-latest-pick" className="text-muted-foreground">
                Latest pick:{" "}
                <span className="text-foreground font-semibold">
                  {state.latestAppliedPick.playerName}
                </span>{" "}
                ({appliedLabel(state.latestAppliedPick)})
              </span>
            )}
            {state.currentPickNumber !== null && (
              <span data-testid="live-current-pick" className="text-muted-foreground">
                Current pick:{" "}
                <span className="text-foreground font-semibold">
                  {overallToLabel(state.currentPickNumber, state.leagueSize)}
                </span>
              </span>
            )}
            {state.userNextPickNumber !== null && (
              <span data-testid="live-your-pick" className="text-muted-foreground">
                Your pick:{" "}
                <span className="text-foreground font-semibold">
                  {overallToLabel(state.userNextPickNumber, state.leagueSize)}
                </span>
              </span>
            )}
          </span>
        )}

        {/* Connected but nothing new yet — reassure the user. */}
        {connectedNoData && (
          <span
            className="text-xs text-muted-foreground"
            data-testid="live-waiting"
          >
            Waiting for {state.providerLabel} draft update…
          </span>
        )}

        {latest && !hasConflict && !connectedNoData && (
          <span
            className={cn(
              "text-xs truncate max-w-[36ch]",
              latest.kind === "warning"
                ? "text-primary"
                : "text-muted-foreground",
            )}
            data-testid="live-latest-event"
          >
            {latest.message}
          </span>
        )}
        {state.unmatchedCount > 0 && (
          <span
            className="text-xs text-primary"
            data-testid="live-unmatched-count"
          >
            {state.unmatchedCount} unmatched pick
            {state.unmatchedCount === 1 ? "" : "s"}
          </span>
        )}
        <div className="flex-1" />
        {state.paused && !hasConflict && (
          <span className="text-xs font-bold text-primary">Auto-sync paused</span>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          data-testid="live-pause-toggle"
          onClick={() => session.setPaused(!state.paused)}
          disabled={hasConflict}
        >
          {state.paused ? (
            <>
              <Play className="h-3 w-3 mr-1" /> Resume
            </>
          ) : (
            <>
              <Pause className="h-3 w-3 mr-1" /> Pause
            </>
          )}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          data-testid="live-reconnect"
          onClick={() => session.reconnect()}
        >
          <RefreshCw className="h-3 w-3 mr-1" /> Reconnect
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          data-testid="live-feed-toggle"
          onClick={() => setShowFeed((v) => !v)}
        >
          Activity{" "}
          {showFeed ? (
            <ChevronUp className="h-3 w-3 ml-1" />
          ) : (
            <ChevronDown className="h-3 w-3 ml-1" />
          )}
        </Button>
      </div>

      {isEspn && !espnNoteDismissed && !hasConflict && (
        <div
          className="flex items-start gap-2 px-4 py-2.5 border-t border-border/40 bg-muted/40"
          data-testid="live-espn-delay-note"
        >
          <Info className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
          <p className="flex-1 text-xs text-muted-foreground leading-relaxed">
            ESPN does not provide live pick updates during drafts. Use Quick
            Pick to keep Set the Edge synchronized.
          </p>
          <Button
            size="sm"
            variant="secondary"
            className="h-7 px-2 text-xs shrink-0"
            data-testid="live-espn-quick-pick"
            onClick={openQuickPick}
          >
            <Zap className="h-3 w-3 mr-1" /> Quick Pick
          </Button>
          <button
            type="button"
            data-testid="live-espn-note-dismiss"
            aria-label="Dismiss"
            onClick={dismissEspnNote}
            className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/50 transition-colors shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {hasConflict && (
        <div
          className="px-4 py-3 border-t border-destructive/40 bg-destructive/10"
          data-testid="live-conflict"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold">
                Draft state differs from {state.providerLabel}
              </p>
              <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                {state.conflicts.map((c) => (
                  <li key={c.overallPick} data-testid={`conflict-${c.overallPick}`}>
                    Pick {c.overallPick}: you have{" "}
                    <span className="text-foreground font-semibold">
                      {c.localPlayerName}
                    </span>
                    , {state.providerLabel} has{" "}
                    <span className="text-foreground font-semibold">
                      {c.providerPlayerName}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex gap-2 flex-wrap">
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  data-testid="conflict-accept-provider"
                  onClick={() => session.acceptProvider()}
                >
                  Accept {state.providerLabel}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  data-testid="conflict-keep-local"
                  onClick={() => session.keepLocal()}
                >
                  Keep Local
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showFeed && (
        <div
          className="px-4 py-2 border-t border-border/40 max-h-40 overflow-y-auto custom-scrollbar"
          data-testid="live-feed"
        >
          {state.feed.length === 0 ? (
            <p className="text-xs text-muted-foreground">No activity yet.</p>
          ) : (
            <ul className="space-y-1">
              {state.feed.map((item) => (
                <li key={item.id} className="flex gap-2 text-xs">
                  <span className="text-muted-foreground/60 font-mono shrink-0">
                    {new Date(item.at).toLocaleTimeString()}
                  </span>
                  <span
                    className={cn(
                      item.kind === "warning" && "text-primary",
                      item.kind === "pick" && "text-foreground",
                      item.kind === "status" && "text-muted-foreground",
                    )}
                  >
                    {item.message}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
