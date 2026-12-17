import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@workspace/brand", () => ({
  BrandHeader: ({ children }: { children: React.ReactNode }) => (
    <header data-testid="brand-header">{children}</header>
  ),
  BrandIdentity: () => <div data-testid="brand-identity" />,
}));

let entitlements = {
  isPremium: false,
  isSignedIn: false,
  isLoading: false,
  isFounder: false,
  refetch: () => {},
};
vi.mock("@workspace/access", () => ({
  BetaBadge: () => <span data-testid="beta-badge">Beta</span>,
  FeedbackButton: () => <div data-testid="feedback" />,
  UpgradeModal: () => null,
  track: () => {},
  AnalyticsEvents: { premiumFeatureClicked: "premium_feature_clicked" },
  useEntitlements: () => entitlements,
  useAccountGate: () => ({
    isSignedIn: entitlements.isSignedIn,
    requireAccount: () => {},
    gateModal: null,
  }),
}));

const useWeeklyBoardSpy = vi.fn(() => ({
  data: null,
  loading: false,
  error: null,
  refetch: vi.fn(),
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
});

describe("App - weekly-only public contract", () => {
  it("has no public mode switch or season-only tabs/market strip", () => {
    render(<App />);
    expect(screen.queryByTestId("mode-season")).toBeNull();
    expect(screen.queryByTestId("mode-weekly")).toBeNull();
    expect(screen.queryByTestId("tab-browser")).toBeNull();
    expect(screen.queryByTestId("tab-disagreements")).toBeNull();
    expect(screen.queryByTestId("tab-profile")).toBeNull();
    expect(screen.queryByTestId("market-data-strip")).toBeNull();
    expect(screen.queryByText(/Season Long/i)).toBeNull();
  });

  it("always shows the Premium badge", () => {
    render(<App />);
    expect(screen.getByTestId("premium-badge")).toBeTruthy();
  });
});

describe("App - weekly gating", () => {
  it("free signed-in users see WeeklyGate and do not fetch", () => {
    entitlements = { ...entitlements, isSignedIn: true };
    render(<App />);
    expect(screen.getByTestId("weekly-gate")).toBeTruthy();
    expect(screen.queryByTestId("weekly-view")).toBeNull();
    expect(useWeeklyBoardSpy).toHaveBeenLastCalledWith(false);
  });

  it("free guests see WeeklyGate and do not fetch", () => {
    render(<App />);
    expect(screen.getByTestId("weekly-gate")).toBeTruthy();
    expect(useWeeklyBoardSpy).toHaveBeenLastCalledWith(false);
  });

  it("premium users render WeeklyView and enable fetching", () => {
    entitlements = { ...entitlements, isPremium: true, isSignedIn: true };
    render(<App />);
    expect(screen.getByTestId("weekly-view")).toBeTruthy();
    expect(screen.queryByTestId("weekly-gate")).toBeNull();
    expect(useWeeklyBoardSpy).toHaveBeenLastCalledWith(true);
  });

  it("entitlement loading shows loading and disables fetching", () => {
    entitlements = { ...entitlements, isSignedIn: true, isLoading: true };
    render(<App />);
    expect(screen.getByTestId("weekly-entitlements-loading")).toBeTruthy();
    expect(screen.queryByTestId("weekly-gate")).toBeNull();
    expect(screen.queryByTestId("weekly-view")).toBeNull();
    expect(useWeeklyBoardSpy).toHaveBeenLastCalledWith(false);
  });

  it("admin refresh invokes the weekly refresh path", () => {
    entitlements = { ...entitlements, isPremium: true, isSignedIn: true };
    weeklyAdminRefresh = { ...weeklyAdminRefresh, isAdmin: true };
    render(<App />);
    fireEvent.click(screen.getByTestId("weekly-refresh"));
    expect(refreshWeeklySpy).toHaveBeenCalledTimes(1);
  });
});