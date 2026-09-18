import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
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
  location: [ "/account", vi.fn() ]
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
  useLocation: () => mocks.location,
}));

describe("Account Entitlements", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    delete window.location;
    window.location = { ...window.location, href: "http://localhost/", search: "" } as any;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("shows loading state", () => {
    mocks.entitlements = { isLoading: true, isError: false, entitlements: null, refetch: vi.fn() };
    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe(""); // the loader inside
  });

  it("shows error state with retry", () => {
    mocks.entitlements = { isLoading: false, isError: true, entitlements: null, refetch: vi.fn() };
    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe("Unavailable");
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
    mocks.entitlements = { isLoading: false, isError: false, entitlements: { isFounder: false, isPremium: true, subscriptionStatus: "active", subscriptionInterval: "monthly", currentPeriodEnd: "2025-01-01T00:00:00Z" }, refetch: vi.fn() };
    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe("Premium");
    expect(screen.getByTestId("button-manage-billing")).toBeTruthy();
    expect(screen.getByText(/active/i)).toBeTruthy();
    expect(screen.getByText(/monthly/i)).toBeTruthy();
  });

  it("shows Founder status without billing management", () => {
    mocks.entitlements = { isLoading: false, isError: false, entitlements: { isFounder: true, isPremium: true }, refetch: vi.fn() };
    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe("Founder");
    expect(screen.getByTestId("founder-badge")).toBeTruthy();
    expect(screen.queryByTestId("button-manage-billing")).toBeNull();
  });

  it("handles portal redirect for Premium users", async () => {
    mocks.entitlements = { isLoading: false, isError: false, entitlements: { isFounder: false, isPremium: true, subscriptionStatus: "active", subscriptionInterval: "monthly" }, refetch: vi.fn() };
    vi.mocked(global.fetch).mockImplementation(async (url) => {
      if (url === "/api/billing/portal") {
        return { ok: true, json: async () => ({ url: "https://billing.stripe.com" }) } as any;
      }
      return { ok: true, json: async () => ({}) } as any;
    });

    render(<Account />);
    const manageBtn = screen.getByTestId("button-manage-billing");
    fireEvent.click(manageBtn);

    await waitFor(() => {
      expect(window.location.href).toBe("https://billing.stripe.com");
    });
  });

  it("shows portal error inline", async () => {
    mocks.entitlements = { isLoading: false, isError: false, entitlements: { isFounder: false, isPremium: true, subscriptionStatus: "active", subscriptionInterval: "monthly" }, refetch: vi.fn() };
    vi.mocked(global.fetch).mockImplementation(async (url) => {
      if (url === "/api/billing/portal") {
        return { ok: false, json: async () => ({ error: "Portal error" }) } as any;
      }
      return { ok: true, json: async () => ({}) } as any;
    });

    render(<Account />);
    const manageBtn = screen.getByTestId("button-manage-billing");
    fireEvent.click(manageBtn);

    await waitFor(() => {
      expect(screen.getByTestId("text-billing-error").textContent).toBe("Portal error");
    });
  });

  it("shows pending state when ?billing=pending", () => {
    window.location = { ...window.location, search: "?billing=pending" } as any;
    mocks.entitlements = { isLoading: false, isError: false, entitlements: { isFounder: false, isPremium: false }, refetch: vi.fn() };

    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe("Pending...");
    expect(screen.getByText(/Your subscription update is processing/)).toBeTruthy();
    expect(screen.queryByTestId("button-explore-premium")).toBeNull();
    expect(window.location.search).toBe("?billing=pending");
  });

  it("shows comped Premium access without fabricated billing details", () => {
    mocks.entitlements = { isLoading: false, isError: false, entitlements: { isFounder: false, isPremium: true, subscriptionStatus: null, subscriptionInterval: null }, refetch: vi.fn() };
    render(<Account />);
    expect(screen.getByText(/without a paid subscription/i)).toBeTruthy();
    expect(screen.queryByTestId("button-manage-billing")).toBeNull();
    expect(screen.queryByText("Monthly")).toBeNull();
    expect(screen.queryByText("Active")).toBeNull();
  });

  it("shows canceled subscription details and allows upgrading", () => {
    mocks.entitlements = {
      isLoading: false,
      isError: false,
      entitlements: {
        isFounder: false,
        isPremium: false,
        subscriptionStatus: "canceled",
        subscriptionInterval: "annual",
        currentPeriodEnd: "2025-01-01T00:00:00Z",
        cancelAtPeriodEnd: false,
      },
      refetch: vi.fn(),
    };
    render(<Account />);
    expect(screen.getByTestId("text-current-plan").textContent).toBe("Canceled");
    expect(screen.getByText("canceled")).toBeTruthy();
    expect(screen.getByText("annual")).toBeTruthy();
    expect(screen.getByText("Ends On")).toBeTruthy();
    expect(screen.getByTestId("button-explore-premium")).toBeTruthy();
    expect(screen.queryByText(/update your payment details/i)).toBeNull();
  });

  it("does not show a payment-needed warning for incomplete_expired", () => {
    mocks.entitlements = {
      isLoading: false,
      isError: false,
      entitlements: { isFounder: false, isPremium: false, subscriptionStatus: "incomplete_expired", subscriptionInterval: null },
      refetch: vi.fn(),
    };
    render(<Account />);
    expect(screen.queryByText(/update your payment details/i)).toBeNull();
    expect(screen.getByTestId("button-explore-premium")).toBeTruthy();
  });
});
