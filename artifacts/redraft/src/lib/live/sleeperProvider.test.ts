// Sleeper provider polling-lifecycle tests.
//
// Focus: the provider stops polling once the draft is COMPLETE (the board is
// full). Sleeper keeps returning the same full snapshot forever afterward, so
// without an isComplete signal the loop would poll indefinitely.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SleeperProvider } from "@/lib/live/liveDraftProvider";
import type { LiveDraftEvent } from "@/lib/live/liveDraftModels";

// A tiny fake pick payload in Sleeper's raw shape.
function rawPick(pick_no: number) {
  return {
    pick_no,
    round: 1,
    draft_slot: pick_no,
    player_id: `p${pick_no}`,
    is_keeper: null,
    picked_by: "u1",
    metadata: { first_name: "Player", last_name: String(pick_no), position: "RB", team: "KC" },
  };
}

describe("SleeperProvider polling stops at draft completion", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("stops polling once the board is full (picks === teams × rounds)", async () => {
    // A 2-team, 2-round draft → 4 total picks marks completion.
    const provider = new SleeperProvider();
    // Prime expectedTotalPicks via fetchLeague, mocking every endpoint it hits.
    let picksReturned = 2; // draft in progress: 2 of 4 picks made
    let pickFetches = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation((async (url: string) => {
      const u = String(url);
      const json = (body: unknown) =>
        ({ ok: true, status: 200, json: async () => body }) as Response;
      if (/\/user\//.test(u)) return json({ user_id: "u1" });
      if (u.endsWith("/picks")) {
        pickFetches++;
        return json(Array.from({ length: picksReturned }, (_, i) => rawPick(i + 1)));
      }
      if (/\/league\/L1\/users$/.test(u)) return json([{ user_id: "u1", display_name: "Me" }]);
      if (/\/league\/L1\/drafts$/.test(u))
        return json([
          { draft_id: "D1", status: "drafting", draft_order: { u1: 1 }, settings: { rounds: 2 } },
        ]);
      if (/\/league\/L1$/.test(u))
        return json({
          name: "Test",
          total_rosters: 2,
          roster_positions: ["QB", "RB", "BN", "BN"],
          scoring_settings: { rec: 1 },
        });
      return json(null);
    }) as unknown as typeof fetch);

    await provider.connect("me");
    const imported = await provider.fetchLeague("L1");
    // 2 teams (nearest size clamps to 8 — so total picks uses the imported
    // size). Verify the provider captured a positive expected-total signal.
    expect(imported.rounds).toBe(2);

    // Now the draft "completes": the board fills to size × rounds picks.
    picksReturned = imported.size * imported.rounds;

    const events: LiveDraftEvent[] = [];
    const stop = provider.subscribe("D1", (e) => events.push(e));

    // Run the first poll to completion.
    await vi.advanceTimersByTimeAsync(1);
    await vi.runOnlyPendingTimersAsync();

    const fetchesAfterComplete = pickFetches;
    // The final snapshot was delivered...
    expect(events.some((e) => e.type === "picks")).toBe(true);
    expect(events.some((e) => e.type === "status" && e.status === "connected")).toBe(true);

    // ...and polling STOPPED — advancing time schedules no further fetches.
    await vi.advanceTimersByTimeAsync(60000);
    await vi.runOnlyPendingTimersAsync();
    expect(pickFetches).toBe(fetchesAfterComplete);
    stop();
  });

  it("keeps polling while the draft is still in progress", async () => {
    const provider = new SleeperProvider();
    let pickFetches = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation((async (url: string) => {
      const u = String(url);
      const json = (body: unknown) =>
        ({ ok: true, status: 200, json: async () => body }) as Response;
      if (/\/user\//.test(u)) return json({ user_id: "u1" });
      if (u.endsWith("/picks")) {
        pickFetches++;
        return json([rawPick(1)]); // only 1 pick, board not full
      }
      if (/\/league\/L1\/users$/.test(u)) return json([{ user_id: "u1", display_name: "Me" }]);
      if (/\/league\/L1\/drafts$/.test(u))
        return json([
          { draft_id: "D1", status: "drafting", draft_order: { u1: 1 }, settings: { rounds: 2 } },
        ]);
      if (/\/league\/L1$/.test(u))
        return json({
          name: "Test",
          total_rosters: 2,
          roster_positions: ["QB", "RB", "BN", "BN"],
          scoring_settings: { rec: 1 },
        });
      return json(null);
    }) as unknown as typeof fetch);

    await provider.connect("me");
    await provider.fetchLeague("L1");
    const stop = provider.subscribe("D1", () => {});
    await vi.advanceTimersByTimeAsync(1);
    await vi.runOnlyPendingTimersAsync();
    const afterFirst = pickFetches;

    // The board isn't full, so the loop schedules another poll.
    await vi.advanceTimersByTimeAsync(3000);
    await vi.runOnlyPendingTimersAsync();
    expect(pickFetches).toBeGreaterThan(afterFirst);
    stop();
  });
});
