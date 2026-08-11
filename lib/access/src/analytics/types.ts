import type { AnalyticsEventName } from "./events";

/** Resolved account state for the current visitor. */
export type AccountState = "guest" | "free" | "founder" | "premium";

/**
 * The full analytics envelope sent to the collection endpoint. Unknown fields
 * are ignored server-side, so adding to this shape is backwards-compatible.
 */
export interface AnalyticsEvent {
  event: AnalyticsEventName;
  anonymousVisitorId: string;
  sessionId: string;
  /** ISO-8601 timestamp. */
  timestamp: string;
  /** Attribution source (utm_source or classified referrer). */
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  /** Path the visitor first landed on this session. */
  landingPage: string | null;
  /** Which artifact/tool emitted the event (initAnalytics tool). */
  tool: string | null;
  accountState: AccountState;
  /** Referrer hostname, if available. */
  referrerHost: string | null;
  props: Record<string, unknown>;
}

/** Per-event delivery options passed to a transport. */
export interface AnalyticsSendOptions {
  /**
   * When true, the event carries identity meaning and MUST be delivered on an
   * authenticated request (Authorization: Bearer <token>) so the server can
   * derive the clerk_user_id itself. The default transport defers/retries such
   * events until a token is available and never falls back to sendBeacon for
   * them. Anonymous events (default) may use sendBeacon.
   */
  requireAuth?: boolean;
}

/**
 * Pluggable transport. The default posts to the api-server collection
 * endpoint; alternate transports (PostHog/Plausible/GA) can be provided to
 * {@link initAnalytics} without touching any call sites.
 */
export interface AnalyticsTransport {
  send(payload: AnalyticsEvent, options?: AnalyticsSendOptions): void;
}
