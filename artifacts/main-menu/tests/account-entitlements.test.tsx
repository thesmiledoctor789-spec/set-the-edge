import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Account } from "../src/pages/Account";
afterEach(cleanup);

const mocks = {
  auth: {
    isLoaded: true,
    isSignedIn: true,
  },
  clerk: {
    signOut: vi.fn(),
  },
  user: {
    user: {
      firstName: "Test",
      fullName: "Test User",
      primaryEmailAddress: { emailAddress: "test@example.com" },
    },
  },
  entitlements: {
    isLoading: false,
    isError: false,
    entitlements: null as any,
    refetch: vi.fn(),
  },
};

vi.mock("@clerk/react", () => ({
  useAuth: () => mocks.auth,
  useClerk: () => mocks.clerk,
  useUser: () => mocks.user,
}));

vi.mock("@workspace/access", () => ({
  useEntitlements: () => mocks.entitlements,
  FounderBadge: () => <div data-testid="founder-badge" />,
  PREMIUM_FEATURES: ["Feat 1", "Feat 2"],
  PRICING: { annual: { label: "$60" } },
}));

vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

describe("Account Entitlements", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows loading state", () => {
    mocks.entitlements = { isLoading: true, isError: false, entitlements: null, refetch: vi.fn() };
    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe("Loading…");
    expect(screen.queryByTestId("button-explore-premium")).toBeNull();
  });

  it("shows error state with retry", () => {
    mocks.entitlements = { isLoading: false, isError: true, entitlements: null, refetch: vi.fn() };
    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe("Status Unavailable");
    expect(screen.getByText("Could not verify Premium status")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByTestId("button-explore-premium")).toBeNull();
  });

  it("shows Free status and explore CTA", () => {
    mocks.entitlements = { isLoading: false, isError: false, entitlements: { isFounder: false, isPremium: false }, refetch: vi.fn() };
    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe("Free");
    expect(screen.getByTestId("button-explore-premium").getAttribute("href")).toBe("/premium");
  });

  it("shows Premium status and manage CTA", () => {
    mocks.entitlements = { isLoading: false, isError: false, entitlements: { isFounder: false, isPremium: true }, refetch: vi.fn() };
    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe("Premium");
    expect(screen.getByTestId("button-manage-billing")).toBeTruthy();
  });

  it("shows Founder status without billing management", () => {
    mocks.entitlements = { isLoading: false, isError: false, entitlements: { isFounder: true, isPremium: true }, refetch: vi.fn() };
    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe("Founder");
    expect(screen.getByTestId("founder-badge")).toBeTruthy();
    expect(screen.queryByTestId("button-manage-billing")).toBeNull();
  });
});