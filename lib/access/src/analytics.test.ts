import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnalyticsEvents,
  getAnalyticsContextHeaders,
  identify,
  initAnalytics,
  setAnalyticsTokenGetter,
  setAnalyticsAccountState,
  track,
  trackPageView,
  type AnalyticsEvent,
  type AnalyticsSendOptions,
} from "./analytics";
import { ATTRIBUTION_KEY, SESSION_KEY, VISITOR_KEY } from "./analytics";

interface Recorded {
  payload: AnalyticsEvent;
  options?: AnalyticsSendOptions;
}

function recordingTransport(sink: Recorded[]) {
  return {
    send(payload: AnalyticsEvent, options?: AnalyticsSendOptions) {
      sink.push({ payload, options });
    },
  };
}

function initWith(sink: Recorded[]) {
  initAnalytics({ tool: "test", transport: recordingTransport(sink) });
}

describe("analytics identity / PII", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setAnalyticsTokenGetter(null);
  });

  it("identify() never puts a userId (or any PII) into event props", () => {
    const sink: Recorded[] = [];
    initWith(sink);
    sink.length = 0; // drop bootstrap events

    identify("user_clerk_12345");

    const converted = sink.find(
      (r) => r.payload.event === AnalyticsEvents.guestConvertedToAccount,
    );
    expect(converted).toBeDefined();
    // No userId anywhere in props.
    expect(converted!.payload.props).toEqual({});
    expect(JSON.stringify(converted!.payload)).not.toContain("user_clerk_12345");
  });

  it("guest_converted_to_account is flagged requireAuth (authenticated-only)", () => {
    const sink: Recorded[] = [];
    initWith(sink);
    sink.length = 0;

    identify();

    const converted = sink.find(
      (r) => r.payload.event === AnalyticsEvents.guestConvertedToAccount,
    );
    expect(converted?.options?.requireAuth).toBe(true);
  });

  it("ordinary events are NOT requireAuth", () => {
    const sink: Recorded[] = [];
    initWith(sink);
    sink.length = 0;

    track(AnalyticsEvents.toolViewed, { tool: "test" });
    const ev = sink.find((r) => r.payload.event === AnalyticsEvents.toolViewed);
    expect(ev?.options?.requireAuth).toBeFalsy();
  });

  it("fires guest_converted_to_account only once per visitor", () => {
    const sink: Recorded[] = [];
    initWith(sink);
    sink.length = 0;

    identify();
    identify();

    const converts = sink.filter(
      (r) => r.payload.event === AnalyticsEvents.guestConvertedToAccount,
    );
    expect(converts).toHaveLength(1);
  });
});

describe("getAnalyticsContextHeaders", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("returns the visitor id header (string) and attribution JSON header", () => {
    // Seed attribution + visitor via init (direct visit).
    initAnalytics({ tool: "test", transport: recordingTransport([]) });

    const headers = getAnalyticsContextHeaders();
    expect(typeof headers["x-draftiqu-visitor"]).toBe("string");
    expect(headers["x-draftiqu-visitor"]).toBe(localStorage.getItem(VISITOR_KEY));

    // Attribution header is JSON of the stored first/last-touch object.
    expect(headers["x-draftiqu-attribution"]).toBe(localStorage.getItem(ATTRIBUTION_KEY));
    const parsed = JSON.parse(headers["x-draftiqu-attribution"]);
    expect(parsed).toHaveProperty("firstTouch");
    expect(parsed).toHaveProperty("lastTouch");
  });

  it("omits the attribution header when it would exceed 2048 bytes", () => {
    initAnalytics({ tool: "test", transport: recordingTransport([]) });
    // Overwrite attribution with an oversized blob.
    const huge = { firstTouch: { source: "x".repeat(3000) }, lastTouch: null };
    localStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(huge));

    const headers = getAnalyticsContextHeaders();
    expect(headers["x-draftiqu-visitor"]).toBeTruthy();
    expect(headers["x-draftiqu-attribution"]).toBeUndefined();
  });
});

describe("default transport: token resolved at send time", () => {
  // These exercise the real default transport (no override) to confirm auth is
  // checked at send time, not captured at init.
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setAnalyticsTokenGetter(null);
  });

  it("authenticates an ordinary event when a token getter is set AFTER init", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    // Force fetch path (no sendBeacon).
    const originalBeacon = (navigator as unknown as { sendBeacon?: unknown }).sendBeacon;
    (navigator as unknown as { sendBeacon?: unknown }).sendBeacon = undefined;

    try {
      initAnalytics({ tool: "test" }); // default transport
      // Install token getter AFTER init (mirrors useEntitlements effect timing).
      setAnalyticsTokenGetter(async () => "tok_abc");

      track(AnalyticsEvents.toolViewed, {});
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

      const authedCall = fetchMock.mock.calls.find(
        ([, init]) => (init as RequestInit)?.headers &&
          (init as { headers: Record<string, string> }).headers.Authorization ===
            "Bearer tok_abc",
      );
      expect(authedCall).toBeDefined();
    } finally {
      (navigator as unknown as { sendBeacon?: unknown }).sendBeacon = originalBeacon;
      vi.unstubAllGlobals();
    }
  });
});

describe("telemetry privacy at client boundaries", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setAnalyticsTokenGetter(null);
    setAnalyticsAccountState("guest");
    window.history.replaceState({}, "", "/sign-in/sso-callback?__clerk_ticket=PRIVATE&code=SECRET&redirect_url=%2Faccount&league=abc&week=4&interval=year&billing=success&utm_source=email");
  });

  afterEach(() => {
    window.history.replaceState({}, "", "/");
    setAnalyticsTokenGetter(null);
    setAnalyticsAccountState("guest");
    vi.unstubAllGlobals();
  });

  it.each(["guest", "free"] as const)("sanitizes before custom transport for %s without changing routing or props", (accountState) => {
    const sink: Recorded[] = [];
    const locationBefore = window.location.href;
    setAnalyticsAccountState(accountState);
    initWith(sink);
    const props = {
      path: "/callback?STATE=PRIVATE&week=3",
      message: "Failed https://example.test/callback?code=SECRET&league=abc",
      access_token: "PRIVATE",
      code: "TEAM_NOT_FOUND",
      nested: [{ url: "/account?__clerk_db_jwt=PRIVATE&billing=success" }],
    };
    const original = JSON.stringify(props);
    track(AnalyticsEvents.toolViewed, props);
    trackPageView();
    trackPageView("/premium?interval=month&billing=cancelled&redirect_url=PRIVATE");
    expect(sink.length).toBe(4);
    expect(JSON.stringify(sink)).not.toMatch(/PRIVATE|SECRET|redirect_url|__clerk/);
    expect(sink[0].payload.landingPage).toBe("/sign-in/sso-callback?league=abc&week=4&interval=year&billing=success&utm_source=email");
    expect(sink[1].payload.props).toMatchObject({ code: "TEAM_NOT_FOUND", path: "/callback?week=3" });
    expect(sink[2].payload.props.path).toContain("league=abc");
    expect(sink[3].payload.props.path).toBe("/premium?interval=month&billing=cancelled");
    expect(sink[0].payload.accountState).toBe(accountState);
    expect(sink[0].payload.sessionId).toBeTruthy();
    expect(JSON.stringify(props)).toBe(original);
    expect(window.location.href).toBe(locationBefore);
    expect(localStorage.getItem(ATTRIBUTION_KEY)).not.toMatch(/PRIVATE|SECRET/);
  });

  it.each([false, true])("sanitizes default fetch payload without changing auth header (authenticated=%s)", async (authenticated) => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    const originalBeacon = navigator.sendBeacon;
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, writable: true, value: undefined });
    try {
      if (authenticated) setAnalyticsTokenGetter(async () => "AUTHORIZATION_NOT_REDACTED");
      initAnalytics({ tool: "test" });
      trackPageView();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      for (const [, request] of fetchMock.mock.calls) {
        expect(request.body).not.toMatch(/PRIVATE|SECRET|redirect_url|__clerk/);
        expect(JSON.parse(request.body).landingPage).toContain("billing=success");
        expect(request.headers.Authorization).toBe(authenticated ? "Bearer AUTHORIZATION_NOT_REDACTED" : undefined);
      }
    } finally {
      Object.defineProperty(navigator, "sendBeacon", { configurable: true, writable: true, value: originalBeacon });
    }
  });

  it("sanitizes guest beacon bodies before transmission", async () => {
    const beacon = vi.fn().mockReturnValue(true);
    const original = navigator.sendBeacon;
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, writable: true, value: beacon });
    try {
      initAnalytics({ tool: "test" });
      await vi.waitFor(() => expect(beacon).toHaveBeenCalledOnce());
      const blob = beacon.mock.calls[0][1] as Blob;
      const body = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsText(blob);
      });
      expect(body).not.toMatch(/PRIVATE|SECRET|redirect_url|__clerk/);
      expect(JSON.parse(body).event).toBe(AnalyticsEvents.visitorSessionStarted);
    } finally {
      Object.defineProperty(navigator, "sendBeacon", { configurable: true, writable: true, value: original });
    }
  });

  it("repairs stale attribution on header read without rotating IDs or deleting other storage", () => {
    initWith([]);
    const visitor = localStorage.getItem(VISITOR_KEY);
    const session = sessionStorage.getItem(SESSION_KEY);
    localStorage.setItem("unrelated", "keep");
    const touch = {
      source: "email", medium: "newsletter", campaign: "launch", content: null,
      term: null, ref: "https://example.test/?code=PRIVATE&league=abc",
      landingPage: "/callback?__clerk_handshake=PRIVATE&week=3",
      ts: 1234,
    };
    localStorage.setItem(ATTRIBUTION_KEY, JSON.stringify({ firstTouch: touch, lastTouch: touch }));
    const headers = getAnalyticsContextHeaders();
    expect(JSON.stringify(headers)).not.toContain("PRIVATE");
    const state = JSON.parse(headers["x-draftiqu-attribution"]);
    expect(state.firstTouch.landingPage).toBe("/callback?week=3");
    expect(state.firstTouch.ref).toBe("https://example.test/?league=abc");
    expect(state.firstTouch.ts).toBe(1234);
    expect(localStorage.getItem(ATTRIBUTION_KEY)).toBe(headers["x-draftiqu-attribution"]);
    expect(localStorage.getItem(VISITOR_KEY)).toBe(visitor);
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(session);
    expect(localStorage.getItem("unrelated")).toBe("keep");
  });

  it("sanitizes nested URL attribution before storage and preserves existing IDs on re-init", () => {
    const ref = encodeURIComponent("https://example.test/?access_token=PRIVATE&league=abc");
    window.history.replaceState({}, "", `/premium?utm_source=email&utm_content=${ref}&ref=${ref}&interval=year&billing=success`);
    initWith([]);
    const visitor = localStorage.getItem(VISITOR_KEY);
    const session = sessionStorage.getItem(SESSION_KEY);
    initWith([]);
    const stored = localStorage.getItem(ATTRIBUTION_KEY)!;
    expect(stored).not.toContain("PRIVATE");
    expect(JSON.parse(stored).firstTouch.content).toBe("https://example.test/?league=abc");
    expect(JSON.parse(stored).firstTouch.ref).toBe("https://example.test/?league=abc");
    expect(localStorage.getItem(VISITOR_KEY)).toBe(visitor);
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(session);
  });

  it("cleans unusable legacy attribution without touching unrelated storage", () => {
    localStorage.setItem(ATTRIBUTION_KEY, '{"firstTouch":"/callback?code=PRIVATE"');
    localStorage.setItem("unrelated", "keep");
    const headers = getAnalyticsContextHeaders();
    expect(headers["x-draftiqu-attribution"]).toBeUndefined();
    expect(localStorage.getItem(ATTRIBUTION_KEY)).not.toContain("PRIVATE");
    expect(localStorage.getItem("unrelated")).toBe("keep");
  });
});
