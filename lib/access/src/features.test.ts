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
  "customRankings",
  "leagueExports",
  "shareableGraphics",
  "expandedLeagueAnalytics",
] as const;

describe("feature registry", () => {
  it("contains the exact shared feature contract", () => {
    expect(Object.keys(FEATURES)).toHaveLength(25);
    expect(Object.values(FEATURES).filter(({ tier }) => tier === "FREE")).toHaveLength(12);
    expect(Object.values(FEATURES).filter(({ tier }) => tier === "PREMIUM")).toHaveLength(5);
    expect(Object.values(FEATURES).filter(({ tier }) => tier === "COMING_SOON")).toHaveLength(8);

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

  it("keeps free League IQ and existing tool tiers unchanged", () => {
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
    expect(premium.vegasValue).toBe(true);
    expect(premium.liveDraftSync).toBe(true);
    expect(premium.projectionEditing).toBe(true);
    expect(premium.playerCompare).toBe(true);
    expect(premium.pdfExport).toBe(true);

    for (const feature of comingSoonFeatures) {
      expect(free[feature]).toBe(false);
      expect(premium[feature]).toBe(false);
    }
  });
});