import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// ── Mocks: workspace packages + data hooks (isolate the mode-switch behavior)
vi.mock("@workspace/brand", () => ({
  BrandLogo: () => <div data-testid="brand-logo" />,
  BrandWordmark: () => <div data-testid="brand-wordmark" />,
}));
vi.mock("@workspace/access", () => ({
  FeedbackButton: () => <div data-testid="feedback" />,
  track: () => {},
  AnalyticsEvents: {},
  useEntitlements: () => ({ isPremium: false, isSignedIn: false }),
  useAccountGate: () => ({ isSignedIn: false, requireAccount: () => false, gateModal: null }),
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
const useWeeklyBoardSpy = vi.fn(() => ({
  data: null,
  loading: false,
  error: null,
  refetch: () => {},
}));
vi.mock("@/hooks/useWeeklyBoard", () => ({
  useWeeklyBoard: (...args: unknown[]) => useWeeklyBoardSpy(...(args as [])),
}));

import App from "@/App";

afterEach(() => {
  cleanup();
  useWeeklyBoardSpy.mockClear();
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

  it("switching to THIS WEEK shows the weekly board and hides the season tabs", () => {
    render(<App />);
    fireEvent.click(screen.getByTestId("mode-weekly"));
    expect(screen.getByTestId("weekly-view")).toBeTruthy();
    // Season-only UI is gone.
    expect(screen.queryByTestId("tab-browser")).toBeNull();
    expect(screen.queryByTestId("market-data-strip")).toBeNull();
    // Weekly board hook now enabled.
    expect(useWeeklyBoardSpy).toHaveBeenLastCalledWith(true);
  });

  it("switching back to SEASON LONG restores the season view unchanged", () => {
    render(<App />);
    fireEvent.click(screen.getByTestId("mode-weekly"));
    fireEvent.click(screen.getByTestId("mode-season"));
    expect(screen.getByTestId("tab-browser")).toBeTruthy();
    expect(screen.getByTestId("market-data-strip")).toBeTruthy();
    expect(screen.queryByTestId("weekly-view")).toBeNull();
  });
});
