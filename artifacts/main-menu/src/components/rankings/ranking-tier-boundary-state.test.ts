import { describe, expect, it } from "vitest";
import {
  initializeTiers,
  moveList,
  moveTierBoundary,
  readTierOrder,
  reorderTierSeparator,
  shiftTierBoundary,
  type TierOrder,
} from "./ranking-tiers";

const ids = ["a", "b", "c", "d", "e"];
const tiers = [{ id: "s", name: "S" }, { id: "a", name: "A" }, { id: "b", name: "B" }];
const contiguous = (): TierOrder => ({
  ids,
  tiers,
  assignments: { a: "s", b: "s", c: "a", d: "a", e: null },
});

describe("continuous tier boundary state", () => {
  it("initializes named empty tiers with every player in the unassigned tail", () => {
    const initialized = initializeTiers({ ids, tiers: null, assignments: Object.fromEntries(ids.map(id => [id, null])) });
    expect(initialized.tiers?.map(tier => tier.name)).toEqual(["S", "A", "B", "C", "D"]);
    expect(initialized.assignments).toEqual(Object.fromEntries(ids.map(id => [id, null])));
  });

  it("reads an existing contiguous persisted configuration without regeneration", () => {
    const response = {
      set: { tiers },
      entries: ids.map((canonicalPlayerId, index) => ({
        canonicalPlayerId,
        tierId: index < 2 ? "s" : index < 4 ? "a" : null,
      })),
    } as any;
    expect(readTierOrder(response)).toEqual(contiguous());
  });

  it("moves empty initial separators into the tail and immediately assigns the preceding players", () => {
    const allTiers = ["S", "A", "B", "C", "D"].map(name => ({ id: name.toLowerCase(), name }));
    const base: TierOrder = { ids, tiers: allTiers, assignments: Object.fromEntries(ids.map(id => [id, null])) };
    const moved = moveTierBoundary(base, "a", "d");
    expect(moved.ids).toBe(ids);
    expect(moved.tiers?.map(tier => tier.id)).toEqual(["s", "b", "c", "d", "a"]);
    expect(Object.values(moved.assignments)).toEqual(["d", "d", "d", null, null]);
  });

  it("crosses separators by reordering tier identities without changing player order", () => {
    const moved = moveTierBoundary(contiguous(), "s", "d");
    expect(moved.ids).toBe(ids);
    expect(moved.tiers?.map(tier => tier.id)).toEqual(["a", "s", "b"]);
    expect(moved.assignments).toEqual({ a: "a", b: "a", c: "a", d: "s", e: null });
  });

  it("shifts a boundary by one canonical player slot and keeps list/tier membership synchronized", () => {
    const moved = shiftTierBoundary(contiguous(), "a", -1);
    expect(moved.ids).toBe(ids);
    expect(moved.assignments).toEqual({ a: "s", b: "a", c: "a", d: "a", e: null });
    expect(moveList(moved, ["b", "d"], "d", 0)).toEqual({
      ...moved,
      ids: ["a", "d", "c", "b", "e"],
      assignments: { a: "s", d: "a", c: "a", b: "a", e: null },
    });
  });

  it("shifts coincident initial boundaries without reordering tier configuration", () => {
    const allTiers = ["S", "A", "B", "C", "D"].map(name => ({ id: name.toLowerCase(), name }));
    const base: TierOrder = { ids, tiers: allTiers, assignments: Object.fromEntries(ids.map(id => [id, null])) };
    const moved = shiftTierBoundary(base, "a", 1);
    expect(moved.ids).toBe(ids);
    expect(moved.tiers).toEqual(allTiers);
    expect(moved.assignments).toEqual({ a: "s", b: null, c: null, d: null, e: null });
    expect(shiftTierBoundary(base, "a", -1)).toBe(base);
    expect(shiftTierBoundary(base, "s", 1)).toBe(base);
  });

  it("reorders separator identities at fixed slots without moving players", () => {
    const moved = reorderTierSeparator(contiguous(), "a", -1);
    expect(moved.ids).toBe(ids);
    expect(moved.tiers?.map(tier => tier.id)).toEqual(["a", "s", "b"]);
    expect(moved.assignments).toEqual({ a: "a", b: "a", c: "s", d: "s", e: null });
  });

  it("rejects unknown anchors, unknown tiers, noncontiguous state and invalid directions", () => {
    expect(() => moveTierBoundary(contiguous(), "missing", null)).toThrow(/Invalid tier boundary/);
    expect(() => moveTierBoundary(contiguous(), "a", "missing")).toThrow(/Invalid tier boundary/);
    expect(() => moveTierBoundary({ ...contiguous(), assignments: { a: "a", b: "s", c: "a", d: "a", e: null } }, "a", "b"))
      .toThrow(/contiguous/);
    expect(() => shiftTierBoundary(contiguous(), "a", 2 as -1)).toThrow(/direction/);
  });
});