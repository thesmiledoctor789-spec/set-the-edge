// Live Draft Sync — session manager binding a LiveDraftProvider to the app.
//
// Owns connection lifecycle, sync status, the event feed, and conflict
// pausing. Applies picks by handing pure `syncProviderPicks` results to the
// host via a functional draft updater — it never computes recommendations.
import { undoLastPick } from "@/lib/draft/engine";
import type { Draft, PlayerSeed } from "@/lib/draft/models";
import {
  buildPlayerMatcher,
  firstConflictPick,
  syncProviderPicks,
  type PlayerMatcher,
} from "./liveDraftEngine";
import type {
  LiveConflict,
  LiveDraftEvent,
  LiveDraftProvider,
  LivePick,
  SyncStatus,
} from "./liveDraftModels";

export interface LiveFeedItem {
  id: number;
  at: string;
  message: string;
  kind: "pick" | "status" | "warning";
}

export interface LiveSyncState {
  status: SyncStatus;
  providerLabel: string;
  lastSyncAt: string | null;
  /** Auto-sync paused (conflict or manual pause). Manual picks always work. */
  paused: boolean;
  conflicts: LiveConflict[];
  feed: LiveFeedItem[];
  unmatchedCount: number;
}

/** Host bridge: read the current draft and commit a new one. The session
 *  computes sync results OUTSIDE React state updaters so feed/status side
 *  effects never run during a render (updaters must stay pure). */
export interface DraftHost {
  getDraft(): Draft | null;
  setDraft(next: Draft): void;
}

export class LiveDraftSession {
  private provider: LiveDraftProvider;
  private draftId: string;
  private matcher: PlayerMatcher;
  private host: DraftHost;
  private unsubscribe: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private feedSeq = 0;
  private latestPicks: LivePick[] = [];
  private resolvedThroughPick = 0;
  private unmatchedSeen = new Set<number>();

  private state: LiveSyncState;

  constructor(args: {
    provider: LiveDraftProvider;
    draftId: string;
    pool: readonly PlayerSeed[];
    host: DraftHost;
  }) {
    this.provider = args.provider;
    this.draftId = args.draftId;
    this.matcher = buildPlayerMatcher(args.pool);
    this.host = args.host;
    this.state = {
      status: "connecting",
      providerLabel: args.provider.label,
      lastSyncAt: null,
      paused: false,
      conflicts: [],
      feed: [],
      unmatchedCount: 0,
    };
  }

  // ── React binding ────────────────────────────────────────────────────────
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getState = (): LiveSyncState => this.state;
  private setState(patch: Partial<LiveSyncState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }
  private pushFeed(message: string, kind: LiveFeedItem["kind"]) {
    const item: LiveFeedItem = {
      id: ++this.feedSeq,
      at: new Date().toISOString(),
      message,
      kind,
    };
    this.setState({ feed: [item, ...this.state.feed].slice(0, 30) });
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────
  start(): void {
    this.stop();
    this.unsubscribe = this.provider.subscribe(this.draftId, this.onEvent);
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** Manual reconnect after a failure or pause. */
  reconnect(): void {
    this.setState({ status: "connecting" });
    this.pushFeed("Reconnecting…", "status");
    this.start();
  }

  /** Pause/resume automatic pick application (manual picks still work). */
  setPaused(paused: boolean): void {
    this.setState({ paused });
    this.pushFeed(paused ? "Auto-sync paused" : "Auto-sync resumed", "status");
    if (!paused) this.applyLatest();
  }

  // ── Event intake ─────────────────────────────────────────────────────────
  private onEvent = (event: LiveDraftEvent): void => {
    if (event.type === "status") {
      if (event.status !== this.state.status) {
        this.setState({ status: event.status });
        if (event.status === "connected")
          this.pushFeed(
            event.detail ?? `Connected to ${this.provider.label}`,
            "status",
          );
        if (event.status === "reconnecting")
          this.pushFeed(event.detail ?? "Connection lost. Reconnecting.", "warning");
        if (event.status === "disconnected")
          this.pushFeed(
            "Disconnected. You can keep drafting manually and reconnect anytime.",
            "warning",
          );
      }
      return;
    }
    if (event.type === "error") {
      this.pushFeed(event.message, "warning");
      return;
    }
    // picks — merge into the cumulative snapshot (dedupe by overall pick).
    const byOverall = new Map(this.latestPicks.map((p) => [p.overallPick, p]));
    for (const p of event.picks) {
      if (!byOverall.has(p.overallPick)) byOverall.set(p.overallPick, p);
    }
    this.latestPicks = [...byOverall.values()].sort(
      (a, b) => a.overallPick - b.overallPick,
    );
    this.setState({ lastSyncAt: new Date().toISOString() });
    this.applyLatest();
  };

  /** Fold the latest provider snapshot into the local draft. Runs from
   *  timers/event handlers only — never inside a React render. */
  private applyLatest(): void {
    if (this.state.paused) return;
    const draft = this.host.getDraft();
    if (!draft) return;
    const result = syncProviderPicks(
      draft,
      this.latestPicks,
      this.matcher,
      this.resolvedThroughPick,
    );
    if (result.draft !== draft) this.host.setDraft(result.draft);
    for (const pick of result.applied) {
      this.pushFeed(
        `Pick ${pick.overallPick}: ${pick.playerName} (${pick.position})${pick.pickedBy ? ` by ${pick.pickedBy}` : ""}`,
        "pick",
      );
    }
    for (const pick of result.placeholders) {
      this.pushFeed(
        `Pick ${pick.overallPick}: ${pick.playerName} (${pick.position}) isn't in the player pool — added as a placeholder so sync keeps moving.`,
        "pick",
      );
    }
    for (const pick of result.unmatched) {
      if (!this.unmatchedSeen.has(pick.overallPick)) {
        this.unmatchedSeen.add(pick.overallPick);
        this.pushFeed(
          `Pick ${pick.overallPick}: ${pick.playerName} isn't in the player pool. Enter it manually if needed.`,
          "warning",
        );
      }
    }
    if (this.unmatchedSeen.size !== this.state.unmatchedCount)
      this.setState({ unmatchedCount: this.unmatchedSeen.size });
    if (result.conflicts.length > 0) {
      const isNew =
        JSON.stringify(result.conflicts) !==
        JSON.stringify(this.state.conflicts);
      this.setState({ conflicts: result.conflicts, paused: true });
      if (isNew)
        this.pushFeed(
          `Draft state differs from ${this.provider.label} at pick ${firstConflictPick(result.conflicts)}. Review needed.`,
          "warning",
        );
    }
  }

  // ── Conflict resolution (never silent) ───────────────────────────────────

  /** Accept provider state: undo local picks back to the first conflicting
   *  slot, then re-apply the provider history. */
  acceptProvider(): void {
    const conflicts = this.state.conflicts;
    if (conflicts.length === 0) return;
    const from = firstConflictPick(conflicts);
    const draft = this.host.getDraft();
    if (!draft) return;
    // Undo local manual picks back to (and including) the first conflicting
    // slot. undoLastPick itself safely crosses trailing keepers (it returns
    // them to pending), so we only look at the last MANUAL pick each step.
    let next = draft;
    for (;;) {
      const lastManual = [...next.draftHistory]
        .reverse()
        .find((p) => !p.isKeeper);
      if (!lastManual || lastManual.overallPick < from) break;
      const undone = undoLastPick(next);
      if (undone === next) break; // engine refused; avoid infinite loop
      next = undone;
    }
    if (next !== draft) this.host.setDraft(next);
    this.setState({ conflicts: [], paused: false });
    this.pushFeed(`Accepted ${this.provider.label} picks from pick ${from}`, "status");
    this.applyLatest();
  }

  /** Keep local state: provider disagreements at current slots are marked
   *  resolved; sync continues for future picks only. */
  keepLocal(): void {
    if (this.state.conflicts.length === 0) return;
    const maxConflict = Math.max(
      ...this.state.conflicts.map((c) => c.overallPick),
    );
    this.resolvedThroughPick = Math.max(this.resolvedThroughPick, maxConflict);
    this.setState({ conflicts: [], paused: false });
    this.pushFeed(
      `Kept local picks through pick ${maxConflict}; syncing future picks only.`,
      "status",
    );
    this.applyLatest();
  }
}
