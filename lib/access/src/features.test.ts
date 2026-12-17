import { describe, expect, it } from "vitest";
import {
  FEATURES,
  canAccessFeature,
  isFeatureId,
  resolveFeatureAccess,
} from "./features";

const comingSoonFeatures = [
  "advancedPowerRankings",
  "historicalAnalytics",
  "advancedTradeAnalysis",
  "advancedWaiverAnalysis",
  "leagueExports",
  "shareableGraphics",
  "expandedLeagueAnalytics",
] as const;

describe("feature registry", () => {
  it("contains the exact shared feature contract", () => {
    expect(Object.keys(FEATURES)).toHaveLength(25);
    expect(Object.values(FEATURES).filter(({ tier }) => tier === "FREE")).toHaveLength(12);
    expect(Object.values(FEATURES).filter(({ tier }) => tier === "PREMIUM")).toHaveLength(6);
    expect(Object.values(FEATURES).filter(({ tier }) => tier === "COMING_SOON")).toHaveLength(7);
    expect(FEATURES.customRankings.tier).toBe("PREMIUM");

    for (const feature of comingSoonFeatures) {
      expect(FEATURES[feature]).toMatchObject({
        tier: "COMING_SOON",
        plannedTier: "PREMIUM",
      });
    }
  });

  it("denies unknown, prototype, and coming-soon feature names", () => {
    for (const feature of ["unknown", "__proto__", "constructor", "toString"]) {
      expect(isFeatureId(feature)).toBe(false);
      expect(canAccessFeature(feature, true)).toBe(false);
    }
    for (const feature of comingSoonFeatures) {
      expect(canAccessFeature(feature, false)).toBe(false);
      expect(canAccessFeature(feature, true)).toBe(false);
    }
  });

  it("keeps free League Hub and existing tool tiers unchanged", () => {
    const free = resolveFeatureAccess(false);
    const premium = resolveFeatureAccess(true);

    for (const feature of [
      "myLeagues",
      "leagueImport",
      "leagueOverview",
      "powerRankings",
      "matchups",
      "rosters",
      "trades",
      "waivers",
      "leagueSync",
    ] as const) {
      expect(free[feature]).toBe(true);
      expect(premium[feature]).toBe(true);
    }

    expect(free.bestBall).toBe(true);
    expect(free.redraft).toBe(true);
    expect(free.recordPredictor).toBe(true);
    expect(free.vegasValue).toBe(false);
    expect(free.liveDraftSync).toBe(false);
    expect(free.projectionEditing).toBe(false);
    expect(free.playerCompare).toBe(false);
    expect(free.pdfExport).toBe(false);
    expect(free.customRankings).toBe(false);
    expect(premium.vegasValue).toBe(true);
    expect(premium.liveDraftSync).toBe(true);
    expect(premium.projectionEditing).toBe(true);
    expect(premium.playerCompare).toBe(true);
    expect(premium.pdfExport).toBe(true);
    expect(premium.customRankings).toBe(true);

    for (const feature of comingSoonFeatures) {
      expect(free[feature]).toBe(false);
      expect(premium[feature]).toBe(false);
    }
  });
});
import { CUSTOM_RANKINGS_BENEFITS, PREMIUM_FEATURES } from "./constants";
describe("custom rankings benefits", () => {
  it("lists specific premium ranking tools", () => {
    expect(CUSTOM_RANKINGS_BENEFITS.join(" ")).toMatch(/Drag-and-drop/);
    expect(CUSTOM_RANKINGS_BENEFITS.join(" ")).toMatch(/Ranking History/);
    expect(PREMIUM_FEATURES.some(f => f.includes("Custom player rankings"))).toBe(true);
  });
});
