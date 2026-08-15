// Adaptive polling scheduler tests — active/idle/error backoff, and the
// runPollingSubscription loop under fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isRateLimitError,
  PollScheduler,
  runPollingSubscription,
} from "@/lib/live/pollScheduler";
import type { LivePick } from "@/lib/live/liveDraftModels";

function pick(overall: number): LivePick {
  return {
    overallPick: overall,
    round: 1,
    draftSlot: overall,
    playerName: `Player ${overall}`,
    position: "RB",
    nflTeam: "KC",
    providerPlayerId: `p${overall}`,
    isKeeper: false,
  };
}

describe("PollScheduler delay policy", () => {
  it("polls fast while picks arrive", () => {
    const s = new PollScheduler({ activeMs: 3000 });
    expect(s.next({ kind: "picks", newPicks: 2 })).toBe(3000);
    expect(s.next({ kind: "picks", newPicks: 1 })).toBe(3000);
  });

  it("eases off after several idle polls, then snaps back on a new pick", () => {
    const s = new PollScheduler({
      activeMs: 3000,
      idleAfter: 3,
      idleStartMs: 6000,
      idleMaxMs: 10000,
      idleGrowth: 1.35,
    });
    // First idleAfter-1 empty polls stay fast.
    expect(s.next({ kind: "empty" })).toBe(3000); // streak 1
    expect(s.next({ kind: "empty" })).toBe(3000); // streak 2
    // Now backoff engages and grows, capped at idleMax.
    expect(s.next({ kind: "empty" })).toBe(6000); // streak 3
    expect(s.next({ kind: "empty" })).toBe(8100); // 6000 * 1.35
    expect(s.next({ kind: "empty" })).toBe(10000); // capped
    expect(s.next({ kind: "empty" })).toBe(10000); // stays capped
    // A new pick snaps back to fast and resets the idle ramp.
    expect(s.next({ kind: "picks", newPicks: 1 })).toBe(3000);
    expect(s.next({ kind: "empty" })).toBe(3000);
    expect(s.next({ kind: "empty" })).toBe(3000);
    expect(s.next({ kind: "empty" })).toBe(6000); // ramp restarted from start
  });

  it("backs off linearly on errors up to the cap", () => {
    const s = new PollScheduler({ activeMs: 3000, errorMaxMs: 15000 });
    expect(s.next({ kind: "error" })).toBe(3000); // 1 failure
    expect(s.next({ kind: "error" })).toBe(6000); // 2
    expect(s.next({ kind: "error" })).toBe(9000); // 3
    expect(s.next({ kind: "error" })).toBe(12000); // 4
    expect(s.next({ kind: "error" })).toBe(15000); // 5, capped
    expect(s.next({ kind: "error" })).toBe(15000); // capped
    expect(s.failureCount).toBe(6);
    // A success clears the failure streak.
    s.next({ kind: "picks", newPicks: 1 });
    expect(s.failureCount).toBe(0);
  });

  it("backs off harder on a rate-limit (429)", () => {
    const s = new PollScheduler({ activeMs: 3000, rateLimitMs: 15000 });
    // Even on the first failure, a 429 jumps straight to the rate-limit floor.
    expect(s.next({ kind: "error", rateLimited: true })).toBe(15000);
  });

  it("recognizes 429 / rate-limit error messages", () => {
    expect(isRateLimitError(new Error("Sleeper API 429 on /draft"))).toBe(true);
    expect(isRateLimitError(new Error("rate limited"))).toBe(true);
    expect(isRateLimitError(new Error("ESPN API 500"))).toBe(false);
  });
});

describe("runPollingSubscription loop (fake timers)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("schedules fast then idle backoff, snapping back on new picks", async () => {
    const snapshots: LivePick[][] = [
      [pick(1)], // new pick → fast
      [pick(1)], // no new → empty (streak 1)
      [pick(1)], // empty (streak 2)
      [pick(1)], // empty (streak 3) → idle backoff begins
      [pick(1), pick(2)], // new pick → snap back to fast
    ];
    let call = 0;
    const delays: number[] = [];
    const origSetTimeout = globalThis.setTimeout;
    // Spy the delay chosen for the NEXT poll by wrapping setTimeout.
    const spy = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation(((fn: () => void, ms?: number) => {
        if (ms !== undefined && ms > 0) delays.push(ms);
        return origSetTimeout(fn, ms);
      }) as typeof setTimeout);

    const events: string[] = [];
    const stop = runPollingSubscription({
      onEvent: (e) => events.push(e.type === "status" ? `status:${e.status}` : e.type),
      scheduler: new PollScheduler({ activeMs: 3000, idleAfter: 3, idleStartMs: 6000 }),
      fetchPicks: async () => snapshots[Math.min(call++, snapshots.length - 1)],
    });

    // Run the loop enough times to observe the idle ramp then the snap-back.
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(1);
      await vi.runOnlyPendingTimersAsync();
    }
    stop();
    spy.mockRestore();

    // First good poll emits connecting → connected → picks.
    expect(events.slice(0, 3)).toEqual([
      "status:connecting",
      "status:connected",
      "picks",
    ]);
    // Delays observed: fast (3000) three times, then idle (6000), then fast.
    expect(delays).toContain(3000);
    expect(delays).toContain(6000);
    // The idle 6000 appears only AFTER at least three 3000 fast polls.
    const firstIdleIdx = delays.indexOf(6000);
    const fastBeforeIdle = delays.slice(0, firstIdleIdx).filter((d) => d === 3000);
    expect(fastBeforeIdle.length).toBeGreaterThanOrEqual(3);
  });

  it("stops polling once the draft is complete", async () => {
    let calls = 0;
    const stop = runPollingSubscription({
      onEvent: () => {},
      fetchPicks: async () => {
        calls++;
        return [pick(1)];
      },
      isComplete: () => true, // draft already done
    });
    await vi.advanceTimersByTimeAsync(1);
    await vi.runOnlyPendingTimersAsync();
    // First poll runs, delivers the snapshot, then stops — no re-schedule.
    const after = calls;
    await vi.advanceTimersByTimeAsync(60000);
    expect(calls).toBe(after);
    expect(calls).toBe(1);
    stop();
  });

  it("emits reconnecting then disconnected after repeated failures", async () => {
    const statuses: string[] = [];
    const stop = runPollingSubscription({
      onEvent: (e) => {
        if (e.type === "status") statuses.push(e.status);
      },
      scheduler: new PollScheduler({ activeMs: 100, errorMaxMs: 400 }),
      fetchPicks: async () => {
        throw new Error("ESPN API 500");
      },
    });
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(500);
      await vi.runOnlyPendingTimersAsync();
    }
    stop();
    expect(statuses).toContain("connecting");
    expect(statuses).toContain("reconnecting");
    expect(statuses).toContain("disconnected");
    // Reconnecting appears before disconnected (3rd failure flips it).
    expect(statuses.indexOf("reconnecting")).toBeLessThan(
      statuses.indexOf("disconnected"),
    );
  });

  it("emits nothing further when unsubscribed while a poll is in flight", async () => {
    let release!: (picks: LivePick[]) => void;
    const inFlight = new Promise<LivePick[]>((r) => {
      release = r;
    });
    const events: string[] = [];
    const stop = runPollingSubscription({
      onEvent: (e) =>
        events.push(e.type === "status" ? `status:${e.status}` : e.type),
      fetchPicks: () => inFlight, // never resolves until we release it
    });

    // Kick off the first poll; it now awaits the in-flight fetch.
    await vi.advanceTimersByTimeAsync(1);
    // Only the initial connecting status has been emitted so far.
    expect(events).toEqual(["status:connecting"]);

    // Unsubscribe WHILE the fetch is still pending, then resolve it.
    stop();
    release([pick(1)]);
    await vi.runOnlyPendingTimersAsync();
    await Promise.resolve();

    // The resolved poll must be dropped: no connected/picks events, and no
    // follow-up poll is ever scheduled.
    expect(events).toEqual(["status:connecting"]);
    await vi.advanceTimersByTimeAsync(60000);
    expect(events).toEqual(["status:connecting"]);
  });
});
