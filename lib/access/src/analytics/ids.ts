/**
 * Anonymous identity + session management.
 *
 * - Visitor id: a random UUID persisted in localStorage under a single shared
 *   key so every Set the Edge artifact (same origin) reuses it. This is NOT a
 *   fingerprint — it carries no PII and can be cleared by the user.
 * - Session id: a random UUID in sessionStorage with a 30-minute inactivity
 *   rollover. A fresh session id is minted after 30 min of inactivity.
 */

export const VISITOR_KEY = "draftiqu.visitor.v1";
export const SESSION_KEY = "draftiqu.session.v1";
export const SESSION_LAST_ACTIVE_KEY = "draftiqu.session.lastActive.v1";
export const CONVERTED_KEY = "draftiqu.converted.v1";

export const SESSION_INACTIVITY_MS = 30 * 60 * 1000; // 30 minutes

/** Generate a RFC4122 v4 UUID, falling back to a Math.random impl. */
export function generateUuid(): string {
  const c: Crypto | undefined =
    typeof globalThis !== "undefined" ? (globalThis.crypto as Crypto | undefined) : undefined;
  if (c && typeof c.randomUUID === "function") {
    return c.randomUUID();
  }
  if (c && typeof c.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
    return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex
      .slice(6, 8)
      .join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`.replace(
      /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
      "$1-$2-$3-$4-$5",
    );
  }
  // Last-resort (non-crypto) fallback.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Get (or lazily create) the shared anonymous visitor id. */
export function getVisitorId(storage: Storage): string {
  try {
    const existing = storage.getItem(VISITOR_KEY);
    if (existing) return existing;
    const id = generateUuid();
    storage.setItem(VISITOR_KEY, id);
    return id;
  } catch {
    // Storage unavailable (e.g. private mode): return an ephemeral id.
    return generateUuid();
  }
}

export interface SessionResult {
  sessionId: string;
  /** True when this call minted a brand-new session (fire visitor_session_started). */
  isNew: boolean;
}

/**
 * Resolve the current session, rolling over after {@link SESSION_INACTIVITY_MS}
 * of inactivity. `now` is injectable for testing. Also refreshes the
 * last-active timestamp so subsequent calls extend the window.
 */
export function getOrCreateSession(storage: Storage, now: number): SessionResult {
  try {
    const existing = storage.getItem(SESSION_KEY);
    const lastActiveRaw = storage.getItem(SESSION_LAST_ACTIVE_KEY);
    const lastActive = lastActiveRaw === null ? null : Number(lastActiveRaw);
    const expired =
      !existing ||
      lastActive === null ||
      Number.isNaN(lastActive) ||
      now - lastActive > SESSION_INACTIVITY_MS;

    if (expired) {
      const sessionId = generateUuid();
      storage.setItem(SESSION_KEY, sessionId);
      storage.setItem(SESSION_LAST_ACTIVE_KEY, String(now));
      return { sessionId, isNew: true };
    }

    storage.setItem(SESSION_LAST_ACTIVE_KEY, String(now));
    return { sessionId: existing, isNew: false };
  } catch {
    return { sessionId: generateUuid(), isNew: true };
  }
}

/** Bump the session's last-active timestamp (call on activity/track). */
export function touchSession(storage: Storage, now: number): void {
  try {
    storage.setItem(SESSION_LAST_ACTIVE_KEY, String(now));
  } catch {
    /* ignore */
  }
}

/**
 * Mark this visitor as converted to an account, returning true only the FIRST
 * time (so `guest_converted_to_account` fires exactly once per visitor id).
 */
export function markConvertedOnce(storage: Storage): boolean {
  try {
    if (storage.getItem(CONVERTED_KEY)) return false;
    storage.setItem(CONVERTED_KEY, "1");
    return true;
  } catch {
    return false;
  }
}
