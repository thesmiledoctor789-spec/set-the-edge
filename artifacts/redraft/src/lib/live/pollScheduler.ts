// Adaptive polling scheduler shared by the Sleeper + ESPN live providers.
//
// A single tiny state machine decides how long to wait before the next poll:
//   * ACTIVE  — picks are arriving; poll fast (2.5–3s).
//   * IDLE    — several consecutive polls yielded no new picks; ease off
//               gradually (6–8s, capped ~10s) so we stop hammering a draft
//               that isn't moving, then snap back to fast the instant a new
//               pick shows up.
//   * ERROR   — the poll threw; back off linearly toward ~15s, harder on 429.
//
// The scheduler owns NO transport — it just computes the next delay from the
// outcome of each poll. Providers own the fetch + the timer, so this stays a
// pure, deterministic unit under fake timers.

export interface PollSchedulerOptions {
  /** Fast interval used while picks are flowing (default 3000). */
  activeMs?: number;
  /** Consecutive empty polls before idle backoff begins (default 3). */
  idleAfter?: number;
  /** First idle delay once backoff engages (default 6000). */
  idleStartMs?: number;
  /** Maximum idle delay (default 10000). */
  idleMaxMs?: number;
  /** Multiplier applied to the idle delay each empty poll (default 1.35). */
  idleGrowth?: number;
  /** Maximum error backoff (default 15000). */
  errorMaxMs?: number;
  /** Delay floor imposed after an HTTP 429 (default 15000). */
  rateLimitMs?: number;
}

/** What a single poll produced — drives the next delay. */
export type PollOutcome =
  | { kind: "picks"; newPicks: number }
  | { kind: "empty" }
  | { kind: "error"; rateLimited?: boolean };

import type { LiveDraftEvent, LivePick } from "./liveDraftModels";

/** True when an error looks like an HTTP 429 (rate limited). Providers throw
 *  Error messages that include the status code, so a substring check is
 *  enough and keeps the scheduler transport-agnostic. */
export function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b/.test(msg) || /rate.?limit/i.test(msg);
}

export class PollScheduler {
  private readonly activeMs: number;
  private readonly idleAfter: number;
  private readonly idleStartMs: number;
  private readonly idleMaxMs: number;
  private readonly idleGrowth: number;
  private readonly errorMaxMs: number;
  private readonly rateLimitMs: number;

  /** Consecutive polls that produced no new picks. */
  private idleStreak = 0;
  /** Consecutive failed polls. */
  private failures = 0;
  /** Current idle delay while easing off (grows toward idleMaxMs). */
  private idleDelay: number;

  constructor(opts: PollSchedulerOptions = {}) {
    this.activeMs = opts.activeMs ?? 3000;
    this.idleAfter = opts.idleAfter ?? 3;
    this.idleStartMs = opts.idleStartMs ?? 6000;
    this.idleMaxMs = opts.idleMaxMs ?? 10000;
    this.idleGrowth = opts.idleGrowth ?? 1.35;
    this.errorMaxMs = opts.errorMaxMs ?? 15000;
    this.rateLimitMs = opts.rateLimitMs ?? 15000;
    this.idleDelay = this.idleStartMs;
  }

  /** Consecutive failure count (providers use it for status transitions). */
  get failureCount(): number {
    return this.failures;
  }

  /** Reset all backoff state (e.g. on a manual reconnect). */
  reset(): void {
    this.idleStreak = 0;
    this.failures = 0;
    this.idleDelay = this.idleStartMs;
  }

  /** Record a poll's outcome and return the delay (ms) before the next poll. */
  next(outcome: PollOutcome): number {
    if (outcome.kind === "error") {
      this.failures += 1;
      if (outcome.rateLimited) {
        // 429: back off at least to the rate-limit floor, and keep climbing
        // if repeated failures already pushed us past it.
        return Math.min(
          this.errorMaxMs,
          Math.max(this.rateLimitMs, this.activeMs * this.failures),
        );
      }
      return Math.min(this.errorMaxMs, this.activeMs * this.failures);
    }

    // Any successful poll clears the failure streak.
    this.failures = 0;

    if (outcome.kind === "picks" && outcome.newPicks > 0) {
      // Snap back to fast polling the moment new picks arrive.
      this.idleStreak = 0;
      this.idleDelay = this.idleStartMs;
      return this.activeMs;
    }

    // Empty poll (no new picks). Stay fast for the first few, then ease off.
    this.idleStreak += 1;
    if (this.idleStreak < this.idleAfter) return this.activeMs;

    const delay = Math.round(this.idleDelay);
    this.idleDelay = Math.min(this.idleMaxMs, this.idleDelay * this.idleGrowth);
    return delay;
  }
}

/**
 * Shared subscribe loop for polling providers (Sleeper + ESPN).
 *
 * Owns the timer + status transitions so both providers stay identical:
 *   * emits connecting → connected on the first good poll,
 *   * reconnecting after a failure, disconnected after 3 straight failures,
 *   * schedules the next poll via {@link PollScheduler} (active/idle/error),
 *   * stops entirely once the draft reports complete (nothing left to sync).
 *
 * `fetchPicks` returns the current full snapshot; `isComplete` (optional) lets
 * a provider signal the draft finished so polling can stop.
 */
export function runPollingSubscription(args: {
  fetchPicks: () => Promise<LivePick[]>;
  onEvent: (event: LiveDraftEvent) => void;
  scheduler?: PollScheduler;
  /** Given the latest snapshot, is the draft finished? Stops polling. */
  isComplete?: (picks: LivePick[]) => boolean;
}): () => void {
  const { fetchPicks, onEvent, isComplete } = args;
  const scheduler = args.scheduler ?? new PollScheduler();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastCount = 0;

  onEvent({ type: "status", status: "connecting" });

  const tick = async () => {
    if (stopped) return;
    let delay: number;
    try {
      const picks = await fetchPicks();
      if (stopped) return;
      onEvent({ type: "status", status: "connected" });
      onEvent({ type: "picks", picks });
      const newPicks = Math.max(0, picks.length - lastCount);
      lastCount = picks.length;
      // Draft finished — deliver the final snapshot, then stop polling.
      if (isComplete?.(picks)) return;
      delay =
        newPicks > 0
          ? scheduler.next({ kind: "picks", newPicks })
          : scheduler.next({ kind: "empty" });
    } catch (err) {
      if (stopped) return;
      delay = scheduler.next({ kind: "error", rateLimited: isRateLimitError(err) });
      onEvent({
        type: "status",
        status: scheduler.failureCount >= 3 ? "disconnected" : "reconnecting",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
    if (!stopped) timer = setTimeout(tick, delay);
  };

  timer = setTimeout(tick, 0);
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
  };
}
