import { describe, expect, it } from "vitest";
import { generateTierAssignments, type Tier, type TierOrder } from "./ranking-tiers";

const tiers: Tier[] = [
  { id: "s", name: "S" },
  { id: "a", name: "A" },
  { id: "b", name: "B" },
];

function base(ids: string[], configuredTiers: Tier[] | null = tiers): TierOrder {
  return {
    ids,
    tiers: configuredTiers,
    assignments: Object.fromEntries(ids.map(id => [id, null])),
  };
}

describe("explicit tier assignment generation", () => {
  it("splits an uneven full ranking into contiguous groups with the remainder in earliest tiers", () => {
    const generated = generateTierAssignments(base(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]));

    expect(generated.ids.map(id => generated.assignments[id])).toEqual([
      "s", "s", "s",
      "a", "a", "a",
      "b", "b",
    ]);
  });

  it("assigns one player to each earliest tier when there are fewer players than tiers", () => {
    const generated = generateTierAssignments(base(["p1", "p2"], tiers));

    expect(generated.assignments).toEqual({ p1: "s", p2: "a" });
    expect(Object.values(generated.assignments)).not.toContain("b");
  });

  it("uses the configured tier ordering rather than tier names or IDs", () => {
    const custom = [tiers[2], tiers[0], tiers[1]];
    const generated = generateTierAssignments(base(["p1", "p2", "p3", "p4"], custom));

    expect(generated.ids.map(id => generated.assignments[id])).toEqual(["b", "b", "s", "a"]);
  });

  it("supports an empty ranking while retaining its configured tiers", () => {
    const source = base([]);
    const generated = generateTierAssignments(source);

    expect(generated.assignments).toEqual({});
    expect(generated.tiers).toBe(source.tiers);
  });

  it("preserves canonical IDs and configured tiers while replacing every existing assignment", () => {
    const source = base(["p3", "p1", "p2"]);
    source.assignments = { p3: "b", p1: null, p2: "s" };

    const generated = generateTierAssignments(source);

    expect(generated.ids).toBe(source.ids);
    expect(generated.tiers).toBe(source.tiers);
    expect(generated.assignments).toEqual({ p3: "s", p1: "a", p2: "b" });
    expect(source.assignments).toEqual({ p3: "b", p1: null, p2: "s" });
  });

  it.each([null, []])("rejects generation without configured tiers (%j)", configuredTiers => {
    expect(() => generateTierAssignments(base(["p1"], configuredTiers)))
      .toThrow("Cannot generate tier assignments without configured tiers.");
  });
});