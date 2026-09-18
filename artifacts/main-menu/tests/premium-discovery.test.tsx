import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Premium } from "../src/pages/Premium";
afterEach(cleanup);

const mocks = {
  entitlements: {
    isLoading: false,
    isError: false,
    isSignedIn: false,
    entitlements: null as any,
    refetch: vi.fn(),
  },
};

vi.mock("@workspace/access", () => ({
  useEntitlements: () => mocks.entitlements,
  PremiumBadge: () => <div data-testid="premium-badge" />,
}));

vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

describe("Premium Discovery Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows loading state when entitlements are resolving", () => {
    mocks.entitlements = {
      isLoading: true,
      isError: false,
      isSignedIn: false,
      entitlements: null,
      refetch: vi.fn(),
    };
    render(<Premium />);
    expect(screen.getByTestId("premium-loading")).toBeTruthy();
    expect(screen.queryByTestId("premium-intro")).toBeNull();
  });

  it("shows error state with retry when entitlements fail", () => {
    mocks.entitlements = {
      isLoading: false,
      isError: true,
      isSignedIn: true,
      entitlements: null,
      refetch: vi.fn(),
    };
    render(<Premium />);
    expect(screen.getByTestId("premium-error")).toBeTruthy();
    expect(screen.queryByTestId("premium-intro")).toBeNull();
  });

  it("shows conceptual intro for unauthenticated users", () => {
    mocks.entitlements = {
      isLoading: false,
      isError: false,
      isSignedIn: false,
      entitlements: null,
      refetch: vi.fn(),
    };
    render(<Premium />);
    expect(screen.getByTestId("premium-intro")).toBeTruthy();
    expect(screen.getByText("Take DraftIQu Further")).toBeTruthy();
  });

  it("shows conceptual intro for free users", () => {
    mocks.entitlements = {
      isLoading: false,
      isError: false,
      isSignedIn: true,
      entitlements: { isPremium: false, isFounder: false },
      refetch: vi.fn(),
    };
    render(<Premium />);
    expect(screen.getByTestId("premium-intro")).toBeTruthy();
  });

  it("shows active status message for Premium subscribers", () => {
    mocks.entitlements = {
      isLoading: false,
      isError: false,
      isSignedIn: true,
      entitlements: { isPremium: true, isFounder: false },
      refetch: vi.fn(),
    };
    render(<Premium />);
    expect(screen.getByTestId("premium-entitled")).toBeTruthy();
    expect(screen.getByText("You are a Premium member.")).toBeTruthy();
    expect(screen.getByText(/manage your subscription/)).toBeTruthy();
  });

  it("shows lifetime status message for Founders", () => {
    mocks.entitlements = {
      isLoading: false,
      isError: false,
      isSignedIn: true,
      entitlements: { isPremium: true, isFounder: true },
      refetch: vi.fn(),
    };
    render(<Premium />);
    expect(screen.getByTestId("premium-entitled")).toBeTruthy();
    expect(screen.getByText(/lifetime Premium access/)).toBeTruthy();
  });
});