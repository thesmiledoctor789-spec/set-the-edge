import { describe, expect, it } from "vitest";
import {
  sanitizeTelemetryText,
  sanitizeTelemetryUrl,
  sanitizeTelemetryValue,
} from "./privacy";

describe("telemetry URL copies", () => {
  it.each([
    "__clerk_handshake", "__clerk_handshake_nonce", "__clerk_db_jwt",
    "__clerk_ticket", "__clerk_invitation_token", "__clerk_created_session",
    "__clerk_redirect_url", "__ClErK_future_param", "__session", "session_id",
    "code", "STATE", "access_token", "refresh_token", "id_token", "oauth_token",
    "client_secret", "code_verifier", "redirect_url", "redirectTo", "callbackUrl",
    "return_to", "sign_in_force_redirect_url", "sign_up_fallback_redirect_url",
    "%5F%5Fclerk_ticket", "%255F%255Fclerk_ticket", "%63%6f%64%65",
  ])("removes all occurrences of %s but retains route/billing context", (key) => {
    const input = `/sign-in/sso-callback?${key}=PRIVATE&league=abc&${key}=OTHER&week=3&interval=year&billing=success&utm_source=email&ref=invite`;
    expect(sanitizeTelemetryUrl(input)).toBe("/sign-in/sso-callback?league=abc&week=3&interval=year&billing=success&utm_source=email&ref=invite");
    expect(input).toContain("PRIVATE");
  });

  it.each([
    ["/callback#access_token=PRIVATE&week=2", "/callback#week=2"],
    ["/callback#CODE=PRIVATE", "/callback"],
    ["/callback#__clerk_db_jwt[PRIVATE]", "/callback"],
    ["/callback#%255f%255fclerk_db_jwt%3DPRIVATE", "/callback"],
    ["/callback#/verify?code=PRIVATE&week=3", "/callback#/verify?week=3"],
    ["/premium?interval=month&billing=cancelled#pricing", "/premium?interval=month&billing=cancelled#pricing"],
    ["/path?utm_content=button%23cta&ref=abc", "/path?utm_content=button%23cta&ref=abc"],
    ["/path?utm_campaign=50%25%20off&league=abc", "/path?utm_campaign=50%25%20off&league=abc"],
    ["https://person:PRIVATE@example.test/path?week=2", "https://example.test/path?week=2"],
    ["//person:PRIVATE@example.test/path?week=2", "//example.test/path?week=2"],
    ["?code=PRIVATE&week=2", "?week=2"],
    ["code=PRIVATE&week=2", "week=2"],
    ["/callback?code%253DPRIVATE%2526week%253D2", "/callback?week=2"],
    ["/callback?code%3DPRIVATE=other&week=2", "/callback?week=2"],
    ["/callback?week=2%26code%3DPRIVATE", "/callback?week=2"],
    ["/callback%3Fcode%3DPRIVATE%26week%3D2", "/callback?week=2"],
    ["https%253A%252F%252Fexample.test%252Fcallback%253Fcode%253DPRIVATE", "https://example.test/callback"],
  ])("sanitizes %s", (input, expected) => {
    expect(sanitizeTelemetryUrl(input)).toBe(expected);
  });

  it("sanitizes nested and multiply encoded URLs under ordinary parameter names", () => {
    const nested = encodeURIComponent(encodeURIComponent("https://person:PRIVATE@example.test/callback?code=SECRET&week=4"));
    const cleaned = sanitizeTelemetryUrl(`/path?ref=${nested}&utm_source=email`)!;
    expect(decodeURIComponent(cleaned)).toBe("/path?ref=https://example.test/callback?week=4&utm_source=email");
    expect(sanitizeTelemetryUrl(cleaned)).toBe(cleaned);
  });

  it.each([
    "/callback?%63ode%=PRIVATE", "/callback?code=%E0%A4%A",
    "%2Fcallback%3Fcode%3DPRIVATE%ZZ",
    "https://[invalid]/?code=PRIVATE", "https:/person:PRIVATE@example.test/?code=x",
    "/callback?ref=%252525252525252525255f%252525252525252525255fclerk_ticket%3DPRIVATE",
  ])("fails closed on malformed input %s", (input) => {
    expect(sanitizeTelemetryUrl(input)).toBeNull();
    expect(sanitizeTelemetryText(`Failed ${input}`)).not.toContain("PRIVATE");
  });

  it("accepts unknown inputs safely and bounds huge input", () => {
    expect(sanitizeTelemetryUrl(null)).toBeNull();
    expect(sanitizeTelemetryUrl({})).toBeNull();
    expect(sanitizeTelemetryUrl("/" + "x".repeat(40_000))).toBeNull();
  });
});

describe("telemetry text and nested values", () => {
  it("redacts embedded auth URLs/query fragments, preserving useful error text", () => {
    expect(sanitizeTelemetryText('Failed "https://example.test/cb?code=PRIVATE&week=3" with ?state=SECRET&league=abc'))
      .toBe('Failed "https://example.test/cb?week=3" with ?league=abc');
    expect(sanitizeTelemetryText("Failed (https://user:PRIVATE@example.test/path)."))
      .toBe("Failed (https://example.test/path).");
    expect(sanitizeTelemetryText("Retry __clerk_ticket=PRIVATE now")).toBe("Retry  now");
    expect(sanitizeTelemetryText("League not found; status 404; code TEAM_NOT_FOUND"))
      .toBe("League not found; status 404; code TEAM_NOT_FOUND");
  });

  it("clones without mutating, drops explicit credentials, and preserves enum codes and analytics IDs", () => {
    const source = {
      sessionId: "12345678-1234-1234-1234-123456789012",
      event: "billing_checkout_failed",
      props: {
        code: "BILLING_UNAVAILABLE", state: "loading", week: 3, interval: "year",
        accessToken: "PRIVATE", authorization: "Bearer PRIVATE", redirect_url: "/private",
        nested: [{ path: "/callback?code=PRIVATE&league=abc", __clerk_ticket: "PRIVATE" }],
        sessionId: "sess_PRIVATE",
      },
    };
    const original = JSON.stringify(source);
    const cleaned = sanitizeTelemetryValue(source);
    expect(cleaned).toEqual({
      sessionId: source.sessionId, event: source.event,
      props: {
        code: "BILLING_UNAVAILABLE", state: "loading", week: 3, interval: "year",
        nested: [{ path: "/callback?league=abc" }],
      },
    });
    expect(JSON.stringify(source)).toBe(original);
    expect(cleaned).not.toBe(source);
  });

  it("bounds recursion/cycles and does not execute getters", () => {
    const source: Record<string, unknown> = { normal: "yes" };
    source.cycle = source;
    Object.defineProperty(source, "getter", { enumerable: true, get() { throw new Error("must not run"); } });
    expect(sanitizeTelemetryValue(source)).toEqual({ normal: "yes", cycle: null });
    let deep: unknown = { token: "PRIVATE" };
    for (let i = 0; i < 30; i++) deep = { deep };
    expect(JSON.stringify(sanitizeTelemetryValue(deep))).not.toContain("PRIVATE");
    expect(sanitizeTelemetryValue([Infinity, undefined, () => 1])).toEqual([null, null, null]);
  });
});