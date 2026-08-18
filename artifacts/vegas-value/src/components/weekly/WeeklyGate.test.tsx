import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// Configurable account-gate mock: guest vs signed-in free user.
let signedIn = false;
const requireAccountSpy = vi.fn(() => signedIn);
vi.mock("@workspace/access", () => ({
  UpgradeModal: ({ open, features }: { open: boolean; features?: readonly string[] }) =>
    open ? (
      <div data-testid="upgrade-modal">
        {(features ?? []).map((f) => (
          <span key={f} data-testid="upgrade-feature">
            {f}
          </span>
        ))}
      </div>
    ) : null,
  track: () => {},
  AnalyticsEvents: { premiumFeatureClicked: "premium_feature_clicked" },
  useAccountGate: () => ({
    isSignedIn: signedIn,
    requireAccount: requireAccountSpy,
    gateModal: null,
  }),
}));

import { WeeklyGate, WEEKLY_PREMIUM_FEATURES } from "@/components/weekly/WeeklyGate";

beforeEach(() => {
  signedIn = false;
  requireAccountSpy.mockClear();
});
afterEach(() => cleanup());

describe("WeeklyGate", () => {
  it("lists the weekly premium features and shows an upgrade CTA", () => {
    render(<WeeklyGate />);
    expect(screen.getByTestId("weekly-gate")).toBeTruthy();
    expect(screen.getByTestId("weekly-gate-upgrade")).toBeTruthy();
    // Spec-mandated bullets appear in the panel highlights.
    for (const label of [
      "Live weekly sportsbook lines",
      "Player props",
      "Market discrepancies",
      "Parlay builder",
    ]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    // The shared feature list constant matches the spec copy.
    expect([...WEEKLY_PREMIUM_FEATURES]).toEqual([
      "Live weekly sportsbook lines",
      "Player props",
      "Market discrepancies",
      "Parlay builder",
    ]);
  });

  it("GUEST: upgrade CTA triggers the account (signup) gate, not the upgrade modal", () => {
    signedIn = false;
    render(<WeeklyGate />);
    fireEvent.click(screen.getByTestId("weekly-gate-upgrade"));
    expect(requireAccountSpy).toHaveBeenCalledWith("vegas-value-weekly");
    expect(screen.queryByTestId("upgrade-modal")).toBeNull();
  });

  it("SIGNED-IN FREE: upgrade CTA opens the upgrade modal with weekly-scoped features", () => {
    signedIn = true;
    render(<WeeklyGate />);
    fireEvent.click(screen.getByTestId("weekly-gate-upgrade"));
    expect(requireAccountSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId("upgrade-modal")).toBeTruthy();
    // Weekly-specific bullets are passed through to the shared modal.
    const features = screen.getAllByTestId("upgrade-feature").map((n) => n.textContent);
    expect(features).toEqual([
      "Live weekly sportsbook lines",
      "Player props",
      "Market discrepancies",
      "Parlay builder",
    ]);
  });
});
