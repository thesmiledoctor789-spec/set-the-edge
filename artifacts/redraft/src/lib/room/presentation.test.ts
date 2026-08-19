import { describe, expect, it } from "vitest";
import type { DecisionFactor } from "@/lib/decision/decisionModels";
import { factorLabel, lineupRoleLabel } from "./presentation";

function factor(
  component: string,
  direction: DecisionFactor["direction"],
  data: DecisionFactor["data"],
): DecisionFactor {
  return { component, direction, magnitude: 1, data };
}

describe("recommendation explanation labels", () => {
  it("explains zero marginal value as immediate lineup opportunity cost", () => {
    expect(
      factorLabel(
        factor("value", "negative", {
          marginalValue: 0,
          lineupRole: "depth",
        }),
      ),
    ).toBe("Limited immediate value behind your current starters");
  });

  it("names the incumbent displaced by a real upgrade", () => {
    expect(
      factorLabel(
        factor("value", "positive", {
          marginalValue: 18.4,
          lineupRole: "upgrade",
          displacedPlayerName: "Current Starter",
        }),
      ),
    ).toBe("Upgrades Current Starter in your starting lineup");
  });

  it("distinguishes starter, FLEX, superflex, upgrade, and depth roles", () => {
    expect(lineupRoleLabel("starter")).toBe("Fills an open starting slot");
    expect(lineupRoleLabel("flex")).toBe("Competes for an open FLEX slot");
    expect(lineupRoleLabel("superflex")).toBe(
      "Fills an open superflex slot",
    );
    expect(lineupRoleLabel("upgrade", "Weak Incumbent")).toBe(
      "Upgrades Weak Incumbent",
    );
    expect(lineupRoleLabel("depth")).toBe(
      "Adds depth behind your current starters",
    );
  });
});