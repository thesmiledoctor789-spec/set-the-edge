import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: {
    getToken: vi.fn(async () => "token"),
    isSignedIn: false as boolean | undefined,
    isLoaded: false,
    userId: null as string | null,
  },
  query: {
    data: undefined as unknown,
    isLoading: false,
    isError: false,
    error: null as Error | null,
    refetch: vi.fn(),
  },
  useQuery: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: vi.fn(),
  };
});

vi.mock("@clerk/react", () => ({
  useAuth: () => mocks.auth,
  useUser: () => ({ user: null }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => {
    mocks.useQuery(options);
    return mocks.query;
  },
}));

import { useEntitlements } from "./useEntitlements";

describe("useEntitlements identity-scoped access", () => {
  beforeEach(() => {
    mocks.auth.isLoaded = false;
    mocks.auth.isSignedIn = false;
    mocks.auth.userId = null;
    mocks.query.data = undefined;
    mocks.query.isLoading = false;
    mocks.query.isError = false;
    mocks.query.error = null;
    mocks.useQuery.mockClear();
  });

  it("fails closed while auth loads and when signed out", () => {
    const loading = useEntitlements();
    expect(loading.isLoading).toBe(true);
    expect(loading.isPremium).toBe(false);
    expect(loading.features).toBeNull();
    expect(loading.canAccess("myLeagues")).toBe(false);

    mocks.auth.isLoaded = true;
    const signedOut = useEntitlements();
    expect(signedOut.isSignedIn).toBe(false);
    expect(signedOut.entitlements).toBeNull();
    expect(signedOut.canAccess("myLeagues")).toBe(false);
  });

  it("uses only explicit server feature grants", () => {
    mocks.auth.isLoaded = true;
    mocks.auth.isSignedIn = true;
    mocks.auth.userId = "user_free";
    mocks.query.data = {
      authenticated: true,
      premium: false,
      isPremium: false,
      isFounder: false,
      features: { myLeagues: true, liveDraftSync: false },
    };

    const free = useEntitlements();
    expect(free.isPremium).toBe(false);
    expect(free.canAccess("myLeagues")).toBe(true);
    expect(free.canAccess("vegasValue")).toBe(false);
    expect(free.canAccess("liveDraftSync")).toBe(false);
    expect(free.canAccess("unknown")).toBe(false);

    mocks.query.data = {
      authenticated: true,
      premium: true,
      isPremium: true,
      isFounder: false,
      features: { myLeagues: true, liveDraftSync: true },
    };
    const premium = useEntitlements();
    expect(premium.isPremium).toBe(true);
    expect(premium.canAccess("liveDraftSync")).toBe(true);
    expect(premium.canAccess("vegasValue")).toBe(false);
  });

  it("drops the previous identity's premium state during auth transitions", () => {
    mocks.auth.isLoaded = true;
    mocks.auth.isSignedIn = true;
    mocks.auth.userId = "user_a";
    mocks.query.data = {
      authenticated: true,
      premium: true,
      isPremium: true,
      isFounder: false,
      features: { liveDraftSync: true },
    };
    expect(useEntitlements().isPremium).toBe(true);

    mocks.auth.isLoaded = false;
    mocks.auth.userId = null;
    const changingUser = useEntitlements();
    expect(changingUser.isPremium).toBe(false);
    expect(changingUser.features).toBeNull();
    expect(changingUser.canAccess("liveDraftSync")).toBe(false);

    mocks.auth.isLoaded = true;
    mocks.auth.userId = "user_b";
    mocks.query.data = undefined;
    mocks.query.isLoading = true;
    const nextUser = useEntitlements();
    expect(nextUser.isPremium).toBe(false);
    expect(nextUser.features).toBeNull();

    const options = mocks.useQuery.mock.calls.at(-1)?.[0] as {
      queryKey: unknown[];
      enabled: boolean;
    };
    expect(options.queryKey).toEqual(["entitlements", "user_b"]);
    expect(options.enabled).toBe(true);
  });

  it("surfaces the current identity's query error without granting access", () => {
    mocks.auth.isLoaded = true;
    mocks.auth.isSignedIn = true;
    mocks.auth.userId = "user_error";
    mocks.query.isError = true;
    mocks.query.error = new Error("network");

    const result = useEntitlements();
    expect(result.isError).toBe(true);
    expect(result.error).toBe(mocks.query.error);
    expect(result.canAccess("myLeagues")).toBe(false);
  });
});