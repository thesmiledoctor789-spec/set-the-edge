import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { Premium } from "../src/pages/Premium";
afterEach(cleanup);

const mocks = {
  auth: {
    isLoaded: true,
    isSignedIn: true,
    getToken: vi.fn().mockResolvedValue("fake-token"),
  },
  entitlements: {
    isLoading: false,
    isError: false,
    isSignedIn: true,
    entitlements: { isPremium: false, isFounder: false },
    refetch: vi.fn(),
  },
  location: [ "/premium", vi.fn() ]
};

vi.mock("@clerk/react", () => ({
  useAuth: () => mocks.auth,
}));

vi.mock("@workspace/access", () => ({
  useEntitlements: () => mocks.entitlements,
  PremiumBadge: () => <div data-testid="premium-badge" />,
  FounderBadge: () => <div data-testid="founder-badge" />,
  PRICING: {
    monthly: { label: "$12", amount: 1200, per: "month" },
    annual: { label: "$60", amount: 6000, per: "year" },
  },
  URLS: { signUp: "/sign-up" },
  CUSTOM_RANKINGS_BENEFITS: ["Drag-and-drop player ordering and Tier View editing"],
  track: vi.fn(),
}));

vi.mock("wouter", () => ({
  Link: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a>,
  useLocation: () => mocks.location,
}));

describe("Premium Discovery Page", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
    delete window.location;
    window.location = { ...window.location, href: "http://localhost/" } as any;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("shows loading state when entitlements are resolving", () => {
    mocks.entitlements = { isLoading: true, isError: false, isSignedIn: false, entitlements: null, refetch: vi.fn() };
    render(<Premium />);
    expect(screen.getByTestId("premium-loading")).toBeTruthy();
  });

  it("shows conceptual intro for unauthenticated users", () => {
    mocks.auth = { isLoaded: true, isSignedIn: false, getToken: vi.fn() };
    mocks.entitlements = { isLoading: false, isError: false, isSignedIn: false, entitlements: null, refetch: vi.fn() };
    render(<Premium />);
    expect(screen.getByTestId("premium-intro")).toBeTruthy();
    expect(screen.getByText("Go deeper with Set the Edge.")).toBeTruthy();
    expect(screen.getByTestId("button-create-free")).toBeTruthy();
    expect(screen.getByTestId("button-upgrade-premium")).toBeTruthy();
  });

  it("shows conceptual intro for free users", () => {
    mocks.auth = { isLoaded: true, isSignedIn: true, getToken: vi.fn() };
    mocks.entitlements = { isLoading: false, isError: false, isSignedIn: true, entitlements: { isPremium: false, isFounder: false }, refetch: vi.fn() };
    render(<Premium />);
    expect(screen.getByTestId("premium-intro")).toBeTruthy();
    expect(screen.getByTestId("button-upgrade-premium")).toBeTruthy();
    expect(screen.queryByTestId("button-create-free")).toBeNull();
    expect(screen.getByText(/Premium today is the custom rankings workspace/)).toBeTruthy();
    expect(screen.getByTestId("premium-roadmap").textContent).toMatch(/not available yet/);
    expect(screen.getByText(/there is no free trial/i)).toBeTruthy();
    expect(screen.getByTestId("toggle-annual").getAttribute("aria-pressed")).toBe("true");
  });

  it("shows active status message for Premium subscribers", () => {
    mocks.auth = { isLoaded: true, isSignedIn: true, getToken: vi.fn() };
    mocks.entitlements = { isLoading: false, isError: false, isSignedIn: true, entitlements: { isPremium: true, isFounder: false, subscriptionStatus: "active", subscriptionInterval: "monthly" }, refetch: vi.fn() };
    render(<Premium />);
    expect(screen.getByTestId("button-manage-subscription")).toBeTruthy();
    expect(screen.getByText("Your current monthly subscription")).toBeTruthy();
  });

  it("shows lifetime status message for Founders", () => {
    mocks.auth = { isLoaded: true, isSignedIn: true, getToken: vi.fn() };
    mocks.entitlements = { isLoading: false, isError: false, isSignedIn: true, entitlements: { isPremium: true, isFounder: true }, refetch: vi.fn() };
    render(<Premium />);
    expect(screen.getByText(/Lifetime Premium/)).toBeTruthy();
  });

  it("handles successful checkout redirection for monthly", async () => {
    mocks.auth = { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("fake-token") };
    mocks.entitlements = { isLoading: false, isError: false, isSignedIn: true, entitlements: { isPremium: false, isFounder: false }, refetch: vi.fn() };

    vi.mocked(global.fetch).mockImplementation(async (url) => {
      if (url === "/api/billing/config") {
        return { ok: true, json: async () => ({
          monthly: { priceId: "price_monthly", amount: 1200, currency: "usd" },
          annual: { priceId: "price_annual", amount: 6000, currency: "usd" },
        }) } as any;
      }
      if (url === "/api/billing/checkout") {
        return { ok: true, json: async () => ({ url: "https://checkout.stripe.com/monthly" }) } as any;
      }
      return { ok: false } as any;
    });

    render(<Premium />);
    const monthlyBtn = screen.getByTestId("toggle-monthly");
    fireEvent.click(monthlyBtn);

    const upgradeBtn = screen.getByTestId("button-upgrade-premium");
    fireEvent.click(upgradeBtn);

    await waitFor(() => {
      expect(window.location.href).toBe("https://checkout.stripe.com/monthly");
    });
    const checkoutCall = vi.mocked(global.fetch).mock.calls.find(([url]) => url === "/api/billing/checkout");
    expect(JSON.parse(String((checkoutCall?.[1] as RequestInit).body))).toEqual({
      priceId: "price_monthly",
      returnPath: "/account?billing=pending&interval=monthly",
    });
  });

  it("handles successful checkout redirection for annual", async () => {
    mocks.auth = { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("fake-token") };
    mocks.entitlements = { isLoading: false, isError: false, isSignedIn: true, entitlements: { isPremium: false, isFounder: false }, refetch: vi.fn() };

    vi.mocked(global.fetch).mockImplementation(async (url) => {
      if (url === "/api/billing/config") {
        return { ok: true, json: async () => ({
          monthly: { priceId: "price_monthly", amount: 1200, currency: "usd" },
          annual: { priceId: "price_annual", amount: 6000, currency: "usd" },
        }) } as any;
      }
      if (url === "/api/billing/checkout") {
        return { ok: true, json: async () => ({ url: "https://checkout.stripe.com/annual" }) } as any;
      }
      return { ok: false } as any;
    });

    render(<Premium />);
    const annualBtn = screen.getByTestId("toggle-annual");
    fireEvent.click(annualBtn);

    const upgradeBtn = screen.getByTestId("button-upgrade-premium");
    fireEvent.click(upgradeBtn);

    await waitFor(() => {
      expect(window.location.href).toBe("https://checkout.stripe.com/annual");
    });
  });

  it("shows checkout error inline", async () => {
    mocks.auth = { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("fake-token") };
    mocks.entitlements = { isLoading: false, isError: false, isSignedIn: true, entitlements: { isPremium: false, isFounder: false }, refetch: vi.fn() };

    vi.mocked(global.fetch).mockImplementation(async (url) => {
      if (url === "/api/billing/config") {
        return { ok: true, json: async () => ({
          monthly: { priceId: "price_monthly", amount: 1200, currency: "usd" },
          annual: { priceId: "price_annual", amount: 6000, currency: "usd" },
        }) } as any;
      }
      if (url === "/api/billing/checkout") {
        return { ok: false, json: async () => ({ error: "Stripe error" }) } as any;
      }
      return { ok: false } as any;
    });

    render(<Premium />);
    const upgradeBtn = screen.getByTestId("button-upgrade-premium");
    fireEvent.click(upgradeBtn);

    await waitFor(() => {
      expect(screen.getByTestId("text-billing-error").textContent).toBe("Stripe error");
    });
  });

  it("rejects a server price that does not match advertised USD pricing", async () => {
    mocks.auth = { isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("fake-token") };
    mocks.entitlements = { isLoading: false, isError: false, isSignedIn: true, entitlements: { isPremium: false, isFounder: false }, refetch: vi.fn() };
    vi.mocked(global.fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        monthly: { priceId: "price_monthly", amount: 999, currency: "usd" },
        annual: { priceId: "price_annual", amount: 6000, currency: "usd" },
      }),
    } as any);

    render(<Premium />);
    fireEvent.click(screen.getByTestId("button-upgrade-premium"));

    await waitFor(() => {
      expect(screen.getByTestId("text-billing-error").textContent).toMatch(/does not match/);
    });
    expect(vi.mocked(global.fetch)).toHaveBeenCalledTimes(1);
  });

  it("opens the billing portal directly for a paid member", async () => {
    mocks.auth = { isLoaded: true, isSignedIn: true, getToken: vi.fn() };
    mocks.entitlements = {
      isLoading: false,
      isError: false,
      isSignedIn: true,
      entitlements: { isPremium: true, isFounder: false, subscriptionStatus: "active", subscriptionInterval: "monthly" },
      refetch: vi.fn(),
    };
    vi.mocked(global.fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ url: "https://billing.stripe.com/session" }),
    } as any);

    render(<Premium />);
    fireEvent.click(screen.getByTestId("button-manage-subscription"));

    await waitFor(() => expect(window.location.href).toBe("https://billing.stripe.com/session"));
    expect(vi.mocked(global.fetch)).toHaveBeenCalledWith("/api/billing/portal", expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
    }));
  });
});
