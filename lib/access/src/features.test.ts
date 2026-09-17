import { describe, expect, it } from "vitest";
import {
  FEATURES,
  canAccessFeature,
  isFeatureId,
  resolveFeatureAccess,
} from "./features";

describe("feature registry", () => {
  it("contains the exact shared feature contract", () => {
    expect(Object.keys(FEATURES)).toHaveLength(18);
    expect(Object.values(FEATURES).filter(({ tier }) => tier === "FREE")).toHaveLength(12);
    expect(Object.values(FEATURES).filter(({ tier }) => tier === "PREMIUM")).toHaveLength(5);
    expect(Object.values(FEATURES).filter(({ tier }) => tier === "COMING_SOON")).toHaveLength(1);
  });

  it("denies unknown, prototype, and coming-soon feature names", () => {
    for (const feature of ["unknown", "__proto__", "constructor", "toString"]) {
      expect(isFeatureId(feature)).toBe(false);
      expect(canAccessFeature(feature, true)).toBe(false);
    }
    expect(canAccessFeature("advancedTradeAnalysis", true)).toBe(false);
  });

  it("resolves free and premium access without enabling coming soon", () => {
    const free = resolveFeatureAccess(false);
    const premium = resolveFeatureAccess(true);
    expect(free.myLeagues).toBe(true);
    expect(free.vegasValue).toBe(false);
    expect(premium.vegasValue).toBe(true);
    expect(premium.advancedTradeAnalysis).toBe(false);
  });
});