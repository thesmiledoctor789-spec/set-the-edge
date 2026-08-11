import { beforeEach, describe, expect, it } from "vitest";
import {
  applyTouch,
  classifyReferrer,
  getAttribution,
  parseAttribution,
  ATTRIBUTION_KEY,
} from "./attribution";

/** Minimal in-memory Storage for deterministic tests. */
function memStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  } as Storage;
}

describe("classifyReferrer", () => {
  it("returns direct for an empty referrer", () => {
    expect(classifyReferrer("")).toBe("direct");
  });

  it("returns unknown for a malformed referrer", () => {
    expect(classifyReferrer("not a url")).toBe("unknown");
  });

  it.each([
    ["https://www.google.com/search?q=x", "google"],
    ["https://google.co.uk/", "google"],
    ["https://www.bing.com/", "bing"],
    ["https://www.youtube.com/watch?v=1", "youtube"],
    ["https://youtu.be/abc", "youtube"],
    ["https://www.tiktok.com/@user", "tiktok"],
    ["https://m.facebook.com/", "facebook"],
    ["https://www.instagram.com/", "instagram"],
    ["https://twitter.com/x", "x"],
    ["https://x.com/x", "x"],
    ["https://t.co/abc", "x"],
    ["https://www.reddit.com/r/ff", "reddit"],
    ["https://someblog.example.com/post", "referral"],
  ] as const)("classifies %s as %s", (referrer, expected) => {
    expect(classifyReferrer(referrer)).toBe(expected);
  });
});

describe("parseAttribution", () => {
  it("prefers UTM params over referrer", () => {
    const p = parseAttribution(
      "?utm_source=newsletter&utm_medium=email&utm_campaign=launch&utm_content=cta&utm_term=draft",
      "https://www.google.com/",
    );
    expect(p).toEqual({
      source: "newsletter",
      medium: "email",
      campaign: "launch",
      content: "cta",
      term: "draft",
      ref: null,
    });
  });

  it("treats ref= invite links as referral and keeps the ref code", () => {
    const p = parseAttribution("?ref=ABC123", "https://www.google.com/");
    expect(p.source).toBe("referral");
    expect(p.medium).toBe("invite");
    expect(p.ref).toBe("ABC123");
  });

  it("falls back to referrer classification with no params", () => {
    const p = parseAttribution("", "https://www.reddit.com/r/ff");
    expect(p.source).toBe("reddit");
    expect(p.ref).toBeNull();
  });
});

describe("first/last-touch semantics", () => {
  let storage: Storage;
  beforeEach(() => {
    storage = memStorage();
  });

  it("writes first-touch once and never overwrites it", () => {
    const first = parseAttribution("?utm_source=google", "");
    applyTouch(storage, first, { isNewSession: true, landingPage: "/", ts: 1000 });

    const second = parseAttribution("?utm_source=facebook", "");
    applyTouch(storage, second, { isNewSession: true, landingPage: "/x", ts: 2000 });

    const state = getAttribution(storage);
    expect(state.firstTouch?.source).toBe("google");
    expect(state.firstTouch?.ts).toBe(1000);
    // last-touch DID update on the new session.
    expect(state.lastTouch?.source).toBe("facebook");
    expect(state.lastTouch?.ts).toBe(2000);
  });

  it("updates last-touch when a new session arrives with a real source", () => {
    applyTouch(storage, parseAttribution("?utm_source=google", ""), {
      isNewSession: true,
      landingPage: "/",
      ts: 1,
    });
    applyTouch(storage, parseAttribution("?utm_source=bing", ""), {
      isNewSession: true,
      landingPage: "/",
      ts: 2,
    });
    expect(getAttribution(storage).lastTouch?.source).toBe("bing");
  });

  it("does NOT downgrade last-touch on a direct-continuation return visit", () => {
    applyTouch(storage, parseAttribution("?utm_source=google", ""), {
      isNewSession: true,
      landingPage: "/",
      ts: 1,
    });
    // A later new session with a bare direct visit must not clobber last-touch.
    applyTouch(storage, parseAttribution("", ""), {
      isNewSession: true,
      landingPage: "/",
      ts: 2,
    });
    expect(getAttribution(storage).lastTouch?.source).toBe("google");
  });

  it("does not update last-touch within the same session", () => {
    applyTouch(storage, parseAttribution("?utm_source=google", ""), {
      isNewSession: true,
      landingPage: "/",
      ts: 1,
    });
    applyTouch(storage, parseAttribution("?utm_source=bing", ""), {
      isNewSession: false,
      landingPage: "/",
      ts: 2,
    });
    expect(getAttribution(storage).lastTouch?.source).toBe("google");
  });

  it("persists under the shared attribution key", () => {
    applyTouch(storage, parseAttribution("?utm_source=google", ""), {
      isNewSession: true,
      landingPage: "/",
      ts: 1,
    });
    expect(storage.getItem(ATTRIBUTION_KEY)).toBeTruthy();
  });
});
