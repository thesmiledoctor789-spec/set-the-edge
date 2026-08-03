// Live Draft banner — sync status, last-sync timestamp, event feed, manual
// reconnect / pause, and conflict resolution (never silent overwrite).
import { useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  RefreshCw,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { LiveDraftSession } from "@/lib/live/liveDraftSync";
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

export function LiveDraftBanner({ session }: { session: LiveDraftSession }) {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [showFeed, setShowFeed] = useState(false);
  const meta = STATUS_META[state.status];
  const latest = state.feed[0];
  const hasConflict = state.conflicts.length > 0;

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
          <span data-testid="live-status">{meta.label}</span>
          <span className="text-muted-foreground font-normal">
            · {state.providerLabel}
          </span>
        </span>
        <span
          className="text-xs text-muted-foreground"
          data-testid="live-last-sync"
        >
          Last synced {timeAgo(state.lastSyncAt)}
        </span>
        {latest && !hasConflict && (
          <span
            className={cn(
              "text-xs truncate max-w-[40ch]",
              latest.kind === "warning"
                ? "text-primary"
                : "text-muted-foreground",
            )}
            data-testid="live-latest-event"
          >
            {latest.message}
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
