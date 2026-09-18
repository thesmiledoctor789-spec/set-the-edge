import type { AnalyticsEvent, AnalyticsSendOptions, AnalyticsTransport } from "./types";
import { sanitizeTelemetryValue } from "./privacy";

type TokenGetter = () => Promise<string | null>;

/** Max attempts to acquire a token for an auth-required event before giving up. */
const AUTH_MAX_ATTEMPTS = 40; // ~20s at 500ms
const AUTH_RETRY_MS = 500;

/**
 * Default transport: POST the envelope to `${apiBase}/api/me/analytics`.
 *
 * Identity comes ONLY from server-side auth. The transport resolves the token
 * at SEND time (not at init), so bootstrap events that fire before the host
 * app installs the token getter are still attributed once a token exists.
 *
 * Delivery rules (best-effort; never throws or blocks the app):
 * - Auth-required events (e.g. guest_converted_to_account): MUST be sent with
 *   an Authorization: Bearer header. If no token getter is registered yet, the
 *   send is deferred and retried until a token is available; it is never
 *   dropped and never sent via sendBeacon.
 * - Signed-in ordinary events: sent via authenticated keepalive fetch so the
 *   server derives clerk_user_id from the token (no userId in the payload).
 * - Anonymous ordinary events: prefer navigator.sendBeacon (unload-safe),
 *   falling back to a keepalive fetch.
 */
export function createDefaultTransport(
  apiBase: string,
  getTokenGetter: () => TokenGetter | null,
): AnalyticsTransport {
  const endpoint = `${apiBase.replace(/\/$/, "")}/api/me/analytics`;

  async function resolveToken(): Promise<string | null> {
    const getter = getTokenGetter();
    if (!getter) return null;
    try {
      return await getter();
    } catch {
      return null;
    }
  }

  function postAuthenticated(body: string, token: string): void {
    void fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body,
      keepalive: true,
    }).catch(() => {
      /* analytics must never break the app */
    });
  }

  function postAnonymous(body: string): void {
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.sendBeacon === "function"
    ) {
      try {
        const blob = new Blob([body], { type: "application/json" });
        if (navigator.sendBeacon(endpoint, blob)) return;
      } catch {
        /* fall through to fetch */
      }
    }
    void fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {
      /* analytics must never break the app */
    });
  }

  /** Deliver an auth-required event, deferring/retrying until a token exists. */
  async function sendRequiringAuth(body: string): Promise<void> {
    for (let attempt = 0; attempt < AUTH_MAX_ATTEMPTS; attempt++) {
      const token = await resolveToken();
      if (token) {
        postAuthenticated(body, token);
        return;
      }
      await new Promise((r) => setTimeout(r, AUTH_RETRY_MS));
    }
    // Gave up after retries; drop silently rather than sending unauthenticated.
  }

  return {
    send(payload: AnalyticsEvent, options?: AnalyticsSendOptions): void {
      const body = JSON.stringify(sanitizeTelemetryValue(payload));

      if (options?.requireAuth) {
        void sendRequiringAuth(body);
        return;
      }

      void (async () => {
        try {
          const token = await resolveToken();
          if (token) {
            postAuthenticated(body, token);
          } else {
            postAnonymous(body);
          }
        } catch {
          /* analytics must never break the app */
        }
      })();
    },
  };
}
