import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const entitlement = vi.hoisted(() => ({
  canAccess: vi.fn<(feature: string) => boolean>(),
  isError: false,
  isLoading: false,
  isSignedIn: true,
}));

vi.mock("./useEntitlements", () => ({
  useEntitlements: () => entitlement,
}));

import { FeatureLockedState } from "./FeatureLockedState";
import { PremiumBadge } from "./PremiumBadge";
import { PremiumGate } from "./PremiumGate";
import { UpgradePrompt } from "./UpgradePrompt";
import { BetaBadge } from "./badges";
import { APP_VERSION } from "./constants";

type TestElement = ReactElement<Record<string, any>>;

describe("shared premium access components", () => {
  beforeEach(() => {
    entitlement.canAccess.mockReset();
    entitlement.canAccess.mockReturnValue(false);
    entitlement.isError = false;
    entitlement.isLoading = false;
    entitlement.isSignedIn = true;
  });

  it("renders the Premium badge label", () => {
    const badge = PremiumBadge({}) as TestElement;
    expect(badge.props.children).toBe("Premium");
  });

  it("keeps the retired status badge non-presentational", () => {
    expect(BetaBadge({})).toBeNull();
    expect(APP_VERSION.toLowerCase()).not.toContain("beta");
  });

  it("uses the real pricing route for the upgrade CTA", () => {
    const prompt = UpgradePrompt({ feature: "Vegas Value" }) as TestElement;
    const children = prompt.props.children as TestElement[];
    const link = children.find((child) => child?.type === "a");
    expect(link?.props.href).toBe("/pricing");
    expect(link?.props.children).toBe("View pricing");
  });

  it.each([
    ["loading", "loading"],
    ["error", "error"],
  ] as const)("fails closed for %s access", (state, reason) => {
    entitlement.isLoading = state === "loading";
    entitlement.isError = state === "error";
    const result = PremiumGate({
      feature: "vegasValue",
      children: "private",
    }) as TestElement;
    expect(result.type).toBe(FeatureLockedState);
    expect(result.props.reason).toBe(reason);
  });

  it("shows login and never renders children while signed out", () => {
    entitlement.isSignedIn = false;
    const result = PremiumGate({
      feature: "myLeagues",
      children: "private",
    }) as TestElement;
    expect(result.type).toBe(FeatureLockedState);
    expect(result.props.reason).toBe("login");
  });

  it("shows upgrade for denied Premium and coming-soon for unavailable metadata", () => {
    const premium = PremiumGate({
      feature: "vegasValue",
      children: "private",
    }) as TestElement;
    expect(premium.props.reason).toBe("upgrade");

    entitlement.canAccess.mockReturnValue(true);
    const comingSoon = PremiumGate({
      feature: "advancedTradeAnalysis",
      children: "private",
    }) as TestElement;
    expect(comingSoon.props.reason).toBe("comingSoon");
  });

  it("fails closed for unknown features and allows explicit server grants", () => {
    const unknown = PremiumGate({
      feature: "notRegistered",
      children: "private",
    }) as TestElement;
    expect(unknown.props.reason).toBe("error");

    entitlement.canAccess.mockReturnValue(true);
    const allowed = PremiumGate({
      feature: "myLeagues",
      children: <span>allowed</span>,
    }) as TestElement;
    expect(allowed.props.children.props.children).toBe("allowed");
  });
});