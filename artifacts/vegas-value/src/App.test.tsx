import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// ── Mocks: workspace packages + data hooks (isolate the mode-switch behavior)
vi.mock("@workspace/brand", () => ({
  BrandLogo: () => <div data-testid="brand-logo" />,
  BrandWordmark: () => <div data-testid="brand-wordmark" />,
}));

// Configurable entitlements mock so we can exercise free vs premium vs loading.
let entitlements = {
  isPremium: false,
  isSignedIn: false,
  isLoading: false,
  isFounder: false,
  refetch: () => {},
};
vi.mock("@workspace/access", () => ({
  FeedbackButton: () => <div data-testid="feedback" />,
  UpgradeModal: ({ open }: { open: boolean }) =>
    open ? <div data-testid="upgrade-modal" /> : null,
  track: () => {},
  AnalyticsEvents: { premiumFeatureClicked: "premium_feature_clicked" },
  useEntitlements: () => entitlements,
  useAccountGate: () => ({
    isSignedIn: entitlements.isSignedIn,
    requireAccount: () => entitlements.isSignedIn,
    gateModal: null,
  }),
}));

vi.mock("@/hooks/useProps", () => ({
  useProps: () => ({ data: null, loading: false, usingFixture: true, error: null }),
}));
vi.mock("@/hooks/useBookStatus", () => ({
  useBookStatus: () => ({ data: null, loading: false, error: null, refetch: () => {} }),
}));
vi.mock("@/hooks/usePlatformData", () => ({
  usePlatformData: () => ({ datasets: {}, syncing: {}, errors: {}, refresh: () => {}, refreshAll: () => {} }),
}));

// Spy for the weekly board hook so we can assert enable/disable.
const refetchWeeklyBoardSpy = vi.fn();
const useWeeklyBoardSpy = vi.fn(() => ({
  data: null,
  loading: false,
  error: null,
  refetch: refetchWeeklyBoardSpy,
}));
vi.mock("@/hooks/useWeeklyBoard", () => ({
  useWeeklyBoard: (...args: unknown[]) => useWeeklyBoardSpy(...(args as [])),
}));
const refreshWeeklySpy = vi.fn();
let weeklyAdminRefresh = {
  isAdmin: false,
  refreshing: false,
  error: null as string | null,
  refresh: refreshWeeklySpy,
};
vi.mock("@/hooks/useWeeklyAdminRefresh", () => ({
  useWeeklyAdminRefresh: () => weeklyAdminRefresh,
}));

import App from "@/App";

beforeEach(() => {
  entitlements = {
    isPremium: false,
    isSignedIn: false,
    isLoading: false,
    isFounder: false,
    refetch: () => {},
  };
  weeklyAdminRefresh = {
    isAdmin: false,
    refreshing: false,
    error: null,
    refresh: refreshWeeklySpy,
  };
});
afterEach(() => {
  cleanup();
  useWeeklyBoardSpy.mockClear();
  refreshWeeklySpy.mockClear();
  refetchWeeklyBoardSpy.mockClear();
});

describe("App — SEASON LONG | THIS WEEK mode switch", () => {
  it("defaults to Season Long and shows the season tabs + market strip", () => {
    render(<App />);
    // Season tabs mounted.
    expect(screen.getByTestId("tab-browser")).toBeTruthy();
    expect(screen.getByTestId("tab-profile")).toBeTruthy();
    // Season market-data strip mounted.
    expect(screen.getByTestId("market-data-strip")).toBeTruthy();
    // Weekly view not mounted.
    expect(screen.queryByTestId("weekly-view")).toBeNull();
    // Weekly board hook called disabled (season active).
    expect(useWeeklyBoardSpy).toHaveBeenCalledWith(false);
  });

  it("switching back to SEASON LONG restores the season view unchanged", () => {
    render(<App />);
    fireEvent.click(screen.getByTestId("mode-weekly"));
    fireEvent.click(screen.getByTestId("mode-season"));
    expect(screen.getByTestId("tab-browser")).toBeTruthy();
    expect(screen.getByTestId("market-data-strip")).toBeTruthy();
    expect(screen.queryByTestId("weekly-view")).toBeNull();
  });

  it("shows a Premium badge on the product", () => {
    render(<App />);
    expect(screen.getByTestId("premium-badge")).toBeTruthy();
  });
});

describe("App — weekly gating (freemium)", () => {
  it("FREE user: THIS WEEK shows the gate, NOT the board, and never fetches weekly data", () => {
    entitlements = { ...entitlements, isPremium: false, isSignedIn: true };
    render(<App />);
    fireEvent.click(screen.getByTestId("mode-weekly"));
    // Gate shown; board withheld.
    expect(screen.getByTestId("weekly-gate")).toBeTruthy();
    expect(screen.queryByTestId("weekly-view")).toBeNull();
    // Weekly board hook stays disabled for non-premium users.
    expect(useWeeklyBoardSpy).toHaveBeenLastCalledWith(false);
  });

  it("FREE user (guest): THIS WEEK also shows the gate", () => {
    entitlements = { ...entitlements, isPremium: false, isSignedIn: false };
    render(<App />);
    fireEvent.click(screen.getByTestId("mode-weekly"));
    expect(screen.getByTestId("weekly-gate")).toBeTruthy();
    expect(screen.queryByTestId("weekly-view")).toBeNull();
  });

  it("PREMIUM user: THIS WEEK loads the weekly board and enables the fetch", () => {
    entitlements = { ...entitlements, isPremium: true, isSignedIn: true };
    render(<App />);
    fireEvent.click(screen.getByTestId("mode-weekly"));
    expect(screen.getByTestId("weekly-view")).toBeTruthy();
    expect(screen.queryByTestId("weekly-gate")).toBeNull();
    // Season-only UI is gone.
    expect(screen.queryByTestId("tab-browser")).toBeNull();
    expect(screen.queryByTestId("market-data-strip")).toBeNull();
    // Weekly board hook now enabled.
    expect(useWeeklyBoardSpy).toHaveBeenLastCalledWith(true);
  });

  it("admin manual Refresh uses the weekly server refresh path", () => {
    entitlements = { ...entitlements, isPremium: true, isSignedIn: true };
    weeklyAdminRefresh = {
      ...weeklyAdminRefresh,
      isAdmin: true,
    };
    render(<App />);
    fireEvent.click(screen.getByTestId("mode-weekly"));
    fireEvent.click(screen.getByTestId("weekly-refresh"));
    expect(refreshWeeklySpy).toHaveBeenCalledTimes(1);
  });

  it("signed-in user with entitlements still loading: shows loading, not the gate or board", () => {
    entitlements = { ...entitlements, isPremium: false, isSignedIn: true, isLoading: true };
    render(<App />);
    fireEvent.click(screen.getByTestId("mode-weekly"));
    expect(screen.getByTestId("weekly-entitlements-loading")).toBeTruthy();
    expect(screen.queryByTestId("weekly-gate")).toBeNull();
    expect(screen.queryByTestId("weekly-view")).toBeNull();
    // No weekly fetch while the plan is unknown.
    expect(useWeeklyBoardSpy).toHaveBeenLastCalledWith(false);
  });

  it("FREE user: Season Long browser is fully usable (no gate, tabs work)", () => {
    entitlements = { ...entitlements, isPremium: false, isSignedIn: false };
    render(<App />);
    // Free season-long UI present with no upgrade prompt.
    expect(screen.getByTestId("tab-browser")).toBeTruthy();
    expect(screen.getByTestId("tab-disagreements")).toBeTruthy();
    expect(screen.getByTestId("tab-profile")).toBeTruthy();
    expect(screen.queryByTestId("weekly-gate")).toBeNull();
    expect(screen.queryByTestId("upgrade-modal")).toBeNull();
  });
});
