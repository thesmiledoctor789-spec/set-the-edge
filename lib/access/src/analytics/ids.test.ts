import { beforeEach, describe, expect, it } from "vitest";
import {
  SESSION_INACTIVITY_MS,
  getOrCreateSession,
  getVisitorId,
  markConvertedOnce,
} from "./ids";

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

describe("getVisitorId", () => {
  it("creates a stable UUID persisted across calls", () => {
    const storage = memStorage();
    const a = getVisitorId(storage);
    const b = getVisitorId(storage);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });
});

describe("session rollover", () => {
  let storage: Storage;
  beforeEach(() => {
    storage = memStorage();
  });

  it("mints a new session on first call", () => {
    const r = getOrCreateSession(storage, 1000);
    expect(r.isNew).toBe(true);
    expect(r.sessionId).toBeTruthy();
  });

  it("reuses the session within the inactivity window", () => {
    const first = getOrCreateSession(storage, 1000);
    const again = getOrCreateSession(storage, 1000 + SESSION_INACTIVITY_MS - 1);
    expect(again.isNew).toBe(false);
    expect(again.sessionId).toBe(first.sessionId);
  });

  it("rolls over after 30 minutes of inactivity", () => {
    const first = getOrCreateSession(storage, 1000);
    const later = getOrCreateSession(storage, 1000 + SESSION_INACTIVITY_MS + 1);
    expect(later.isNew).toBe(true);
    expect(later.sessionId).not.toBe(first.sessionId);
  });

  it("extends the window on each activity so it does not roll over prematurely", () => {
    const first = getOrCreateSession(storage, 0);
    // Activity every 20 min keeps the same session alive well past 30 min total.
    const step = 20 * 60 * 1000;
    const s1 = getOrCreateSession(storage, step);
    const s2 = getOrCreateSession(storage, step * 2);
    expect(s1.isNew).toBe(false);
    expect(s2.isNew).toBe(false);
    expect(s2.sessionId).toBe(first.sessionId);
  });
});

describe("markConvertedOnce", () => {
  it("returns true only the first time (guest_converted one-shot)", () => {
    const storage = memStorage();
    expect(markConvertedOnce(storage)).toBe(true);
    expect(markConvertedOnce(storage)).toBe(false);
    expect(markConvertedOnce(storage)).toBe(false);
  });
});
