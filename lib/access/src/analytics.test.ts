import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnalyticsEvents,
  getAnalyticsContextHeaders,
  identify,
  initAnalytics,
  setAnalyticsTokenGetter,
  track,
  type AnalyticsEvent,
  type AnalyticsSendOptions,
} from "./analytics";
import { ATTRIBUTION_KEY, VISITOR_KEY } from "./analytics";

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
