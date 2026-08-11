// Regression tests for the Draft Profile drag-and-drop ranking bug.
//
// The UI drag handlers compute the new order via moveInRanking on the COMPLETE
// current order and persist it via setRanking. These tests exercise that exact
// pipeline: drag → persist → reload → reset, plus every drag direction the
// spec calls out (up/down one, top, bottom, large jumps).

import { beforeEach, describe, expect, it } from "vitest";
import { completeRanking, moveInRanking } from "./rankings";
import {
  getDraftProfile,
  resetRankingOrder,
  setPlayerPreference,
  setRanking,
  updateDraftProfile,
} from "./draftProfileStore";

// A 30-player pool with ADP == index+1 (default order p01..p30).
const POOL = Array.from({ length: 30 }, (_, i) => ({
  playerId: `p${String(i + 1).padStart(2, "0")}`,
  adp: i + 1,
}));
const DEFAULT_ORDER = POOL.map((p) => p.playerId);

function currentOrder(): string[] {
  return completeRanking(getDraftProfile().rankings, POOL);
}

function assertComplete(order: readonly string[]) {
  // Every player exactly once — no dupes, no gaps, no unranked players.
  expect(order.length).toBe(POOL.length);
  expect(new Set(order).size).toBe(POOL.length);
  for (const p of POOL) expect(order).toContain(p.playerId);
}

/** Simulates the page's handleDrop: move on the complete order, persist. */
function dragTo(dragId: string, targetId: string) {
  const next = moveInRanking(currentOrder(), dragId, targetId);
  setRanking(next, POOL);
  return next;
}

beforeEach(() => {
  localStorage.clear();
  updateDraftProfile((p) => ({ ...p, players: {}, rankings: undefined }));
});

describe("moveInRanking drag semantics", () => {
  it("drags position 20 to position 5; intervening players shift down one", () => {
    const next = moveInRanking(DEFAULT_ORDER, "p20", "p05");
    assertComplete(next);
    expect(next.indexOf("p20")).toBe(4); // now rank 5
    // 1-4 untouched
    expect(next.slice(0, 4)).toEqual(["p01", "p02", "p03", "p04"]);
    // former 5..19 all shift down exactly one
    for (let i = 5; i <= 19; i++)
      expect(next.indexOf(`p${String(i).padStart(2, "0")}`)).toBe(i); // was i-1
    // players after the vacated slot are untouched
    expect(next.indexOf("p21")).toBe(20);
    expect(next[next.length - 1]).toBe("p30");
  });

  it("moves up one, down one, to top, to bottom, and across many positions", () => {
    // up one
    expect(moveInRanking(DEFAULT_ORDER, "p10", "p09").indexOf("p10")).toBe(8);
    // down one
    expect(moveInRanking(DEFAULT_ORDER, "p10", "p11").indexOf("p10")).toBe(10);
    // to top
    expect(moveInRanking(DEFAULT_ORDER, "p30", "p01")[0]).toBe("p30");
    // to bottom
    const bottom = moveInRanking(DEFAULT_ORDER, "p01", "p30");
    expect(bottom[bottom.length - 1]).toBe("p01");
    // across many positions
    const far = moveInRanking(DEFAULT_ORDER, "p28", "p03");
    expect(far.indexOf("p28")).toBe(2);
    for (const o of [bottom, far]) assertComplete(o);
  });

  it("is a no-op for unknown ids or self-drop", () => {
    expect(moveInRanking(DEFAULT_ORDER, "nope", "p05")).toEqual(DEFAULT_ORDER);
    expect(moveInRanking(DEFAULT_ORDER, "p05", "nope")).toEqual(DEFAULT_ORDER);
    expect(moveInRanking(DEFAULT_ORDER, "p05", "p05")).toEqual(DEFAULT_ORDER);
  });
});

describe("drag → persist → reload → reset pipeline", () => {
  it("persists the dragged order; reload resolves identically; reset restores ADP order but keeps prefs", () => {
    // Prefs that must survive both the drag and the reset.
    setPlayerPreference("p07", { tier: 2, favorite: true });
    setPlayerPreference("p12", { fade: true, note: "hold" });

    const dragged = dragTo("p20", "p05");
    assertComplete(dragged);

    // "Reload": resolve fresh from the persisted store.
    expect(currentOrder()).toEqual(dragged);
    // rankOverride derived only for deviations; p01 stayed at consensus.
    const prof = getDraftProfile();
    expect(prof.players["p01"]?.rankOverride).toBeUndefined();
    expect(prof.players["p20"]?.rankOverride).toBe(5);

    // Several more drags, then reset.
    dragTo("p30", "p01");
    dragTo("p02", "p29");
    assertComplete(currentOrder());

    resetRankingOrder();
    expect(currentOrder()).toEqual(DEFAULT_ORDER);
    const after = getDraftProfile();
    expect(after.players["p07"]).toMatchObject({ tier: 2, favorite: true });
    expect(after.players["p12"]).toMatchObject({ fade: true, note: "hold" });
    expect(after.players["p20"]?.rankOverride).toBeUndefined();
  });

  it("dragged order survives a pool re-reconciliation (league/profile reload)", () => {
    const dragged = dragTo("p25", "p02");
    // Reconcile against the same pool (what the page effect does on mount).
    expect(completeRanking(getDraftProfile().rankings, POOL)).toEqual(dragged);
    // Pool gains a player: order preserved, newcomer appended by ADP.
    const bigger = [...POOL, { playerId: "p31", adp: 31 }];
    const re = completeRanking(getDraftProfile().rankings, bigger);
    expect(re.slice(0, 30)).toEqual(dragged);
    expect(re[30]).toBe("p31");
  });
});
