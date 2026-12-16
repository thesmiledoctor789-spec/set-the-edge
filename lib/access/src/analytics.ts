/**
 * Provider-agnostic analytics facade for Set the Edge.
 *
 * Responsibilities:
 * - Maintain an anonymous visitor id (shared localStorage key across all
 *   artifacts) and a rolling session id (30-min inactivity).
 * - Resolve attribution (UTM / ref / referrer) on init.
 * - Build the full event envelope and hand it to a pluggable transport (the
 *   default posts to the api-server collection endpoint).
 *
 * Nothing here calls Clerk directly — the host app passes account state in via
 * {@link setAnalyticsAccountState} and a token getter via
 * {@link setAnalyticsTokenGetter}. Analytics must never throw into the app.
 */
import { AnalyticsEvents, type AnalyticsEventName } from "./analytics/events";
import type { AccountState, AnalyticsEvent, AnalyticsTransport } from "./analytics/types";
import { createDefaultTransport } from "./analytics/transport";
import { sanitizeTelemetryUrl, sanitizeTelemetryValue } from "./analytics/privacy";
import {
  applyTouch,
  getAttribution,
  parseAttribution,
  type AttributionState,
} from "./analytics/attribution";
import {
  getOrCreateSession,
  getVisitorId,
  markConvertedOnce,
  touchSession,
} from "./analytics/ids";

export type {
  AnalyticsEvent,
  AnalyticsTransport,
  AnalyticsSendOptions,
  AccountState,
} from "./analytics/types";
export type { AnalyticsEventName, CanonicalEventName } from "./analytics/events";
export { AnalyticsEvents } from "./analytics/events";
export {
  classifyReferrer,
  parseAttribution,
  getAttribution,
  ATTRIBUTION_KEY,
  type ReferralSource,
  type AttributionState,
  type TouchAttribution,
} from "./analytics/attribution";
export {
  getVisitorId,
  getOrCreateSession,
  VISITOR_KEY,
  SESSION_KEY,
  SESSION_INACTIVITY_MS,
} from "./analytics/ids";

type TokenGetter = () => Promise<string | null>;

interface RuntimeState {
  transport: AnalyticsTransport;
  tool: string | null;
  visitorId: string;
  sessionId: string;
  attribution: AttributionState;
  landingPage: string | null;
  referrerHost: string | null;
  accountState: AccountState;
}

let runtime: RuntimeState | null = null;
let tokenGetter: TokenGetter | null = null;
let currentAccountState: AccountState = "guest";

/** SSR / non-browser guard. */
function hasWindow(): boolean {
  return typeof window !== "undefined";
}

function safeLocalStorage(): Storage | null {
  try {
    return hasWindow() ? window.localStorage : null;
  } catch {
    return null;
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return hasWindow() ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function referrerHostOf(referrer: string): string | null {
  if (!referrer) return null;
  try {
    return new URL(referrer).hostname || null;
  } catch {
    return null;
  }
}

/** Register a Clerk token getter so events can be attributed to the user. */
export function setAnalyticsTokenGetter(getter: TokenGetter | null): void {
  tokenGetter = getter;
}

/**
 * Provide the current account state resolved from `useEntitlements` in the host
 * app. Kept out of the analytics module so it never imports Clerk.
 */
export function setAnalyticsAccountState(state: AccountState): void {
  currentAccountState = state;
  if (runtime) runtime.accountState = state;
}

/**
 * Resolve an {@link AccountState} from the shape returned by `useEntitlements`.
 * Convenience so host apps don't re-implement the mapping.
 */
export function resolveAccountState(input: {
  isSignedIn: boolean;
  isFounder?: boolean;
  isPremium?: boolean;
}): AccountState {
  if (!input.isSignedIn) return "guest";
  if (input.isFounder) return "founder";
  if (input.isPremium) return "premium";
  return "free";
}

export interface InitAnalyticsOptions {
  /** Base URL for the API (default ""; relative to the shared proxy origin). */
  apiBase?: string;
  /** Which artifact/tool is initializing analytics (e.g. "draft-assistant"). */
  tool: string;
  /** Override the transport (PostHog/Plausible/GA). Defaults to the API POST. */
  transport?: AnalyticsTransport;
  /** Injectable clock for testing. */
  now?: () => number;
}

/**
 * Initialize analytics for the current app. Safe to call once per app load;
 * repeated calls re-resolve session/attribution without duplicating the
 * `visitor_session_started` event unless a real session rollover occurs.
 *
 * Fires `visitor_session_started` exactly once per new session.
 */
export function initAnalytics(opts: InitAnalyticsOptions): void {
  if (!hasWindow()) return;

  const now = opts.now ?? (() => Date.now());
  const apiBase = opts.apiBase ?? "";
  const transport = opts.transport ?? createDefaultTransport(apiBase, () => tokenGetter);

  const local = safeLocalStorage();
  const session = safeSessionStorage();

  const visitorId = local ? getVisitorId(local) : "anonymous";
  const nowMs = now();
  const sessionResult = session
    ? getOrCreateSession(session, nowMs)
    : { sessionId: "ephemeral", isNew: true };

  const search = window.location?.search ?? "";
  const referrer = typeof document !== "undefined" ? document.referrer : "";
  const landingPage = window.location
    ? sanitizeTelemetryUrl(window.location.pathname + window.location.search)
    : null;
  const referrerHost = referrerHostOf(referrer);

  const parsed = parseAttribution(search, referrer);
  const attribution = local
    ? applyTouch(local, parsed, {
        isNewSession: sessionResult.isNew,
        landingPage,
        ts: nowMs,
      })
    : { firstTouch: null, lastTouch: null };

  runtime = {
    transport,
    tool: opts.tool,
    visitorId,
    sessionId: sessionResult.sessionId,
    attribution,
    landingPage,
    referrerHost,
    accountState: currentAccountState,
  };

  if (sessionResult.isNew) {
    track(AnalyticsEvents.visitorSessionStarted, {
      ...(parsed.ref ? { ref: parsed.ref } : {}),
    });
  }
}

function currentSource(): {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  ref: string | null;
} {
  const touch = runtime?.attribution.lastTouch ?? runtime?.attribution.firstTouch ?? null;
  return {
    source: touch?.source ?? null,
    medium: touch?.medium ?? null,
    campaign: touch?.campaign ?? null,
    content: touch?.content ?? null,
    term: touch?.term ?? null,
    ref: touch?.ref ?? null,
  };
}

/** Events that MUST be delivered on an authenticated request. */
const AUTH_REQUIRED_EVENTS = new Set<string>([AnalyticsEvents.guestConvertedToAccount]);

/**
 * Track an event. Builds the full envelope from runtime state; if analytics
 * was never initialized (e.g. SSR), the event is silently dropped.
 *
 * Identity is never placed in the payload — for signed-in users the transport
 * attaches a Bearer token and the server derives the account id itself.
 */
export function track(event: AnalyticsEventName, props: Record<string, unknown> = {}): void {
  try {
    if (!runtime) return;

    const session = safeSessionStorage();
    const nowMs = Date.now();
    if (session) touchSession(session, nowMs);

    const attr = currentSource();
    const mergedProps: Record<string, unknown> = { ...props };
    if (attr.ref && mergedProps.ref === undefined) mergedProps.ref = attr.ref;

    const payload: AnalyticsEvent = {
      event,
      anonymousVisitorId: runtime.visitorId,
      sessionId: runtime.sessionId,
      timestamp: new Date(nowMs).toISOString(),
      source: attr.source,
      medium: attr.medium,
      campaign: attr.campaign,
      content: attr.content,
      term: attr.term,
      landingPage: runtime.landingPage,
      tool: runtime.tool,
      accountState: runtime.accountState,
      referrerHost: runtime.referrerHost,
      props: mergedProps,
    };

    runtime.transport.send(sanitizeTelemetryValue(payload) as AnalyticsEvent, {
      requireAuth: AUTH_REQUIRED_EVENTS.has(event),
    });
  } catch {
    /* analytics must never break the app */
  }
}

/** Convenience: fire `page_viewed` for the given path (call on route change). */
export function trackPageView(path?: string): void {
  const page =
    path ??
    (hasWindow() && window.location
      ? window.location.pathname + window.location.search
      : undefined);
  track(AnalyticsEvents.pageViewed, page ? { path: page } : {});
}

/**
 * Signal that the visitor is now signed in, firing
 * `guest_converted_to_account` exactly once per visitor id.
 *
 * IMPORTANT: no user id is ever written into event props — that would leak PII
 * into the public analytics payload. Identity is derived server-side from the
 * Bearer token, which is why this event is sent on an authenticated request
 * (see the auth-required path in the default transport). The `_userId`
 * parameter is accepted for call-site compatibility but is intentionally
 * NOT included in the payload.
 */
export function identify(_userId?: string): void {
  try {
    if (runtime) runtime.accountState = currentAccountState;
    const local = safeLocalStorage();
    const firstTime = local ? markConvertedOnce(local) : false;
    if (firstTime) {
      track(AnalyticsEvents.guestConvertedToAccount);
    }
  } catch {
    /* never break the app */
  }
}

/**
 * Build the analytics context headers other authenticated API calls should
 * forward so the server can stamp attribution onto server-side events
 * (e.g. account_created on GET /api/me/entitlements or /api/feedback/register):
 *
 * - `x-draftiqu-visitor`: the anonymous visitor id string.
 * - `x-draftiqu-attribution`: JSON of the stored first/last-touch state,
 *   omitted if it would exceed the server's 2048-byte cap.
 *
 * Returns an empty object outside the browser or when storage is unavailable.
 */
export function getAnalyticsContextHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const local = safeLocalStorage();
    if (!local) return headers;

    const visitorId = getVisitorId(local);
    if (visitorId) headers["x-draftiqu-visitor"] = visitorId;

    const attribution = getAttribution(local);
    if (attribution.firstTouch || attribution.lastTouch) {
      const json = JSON.stringify(sanitizeTelemetryValue(attribution));
      if (json.length <= 2048) headers["x-draftiqu-attribution"] = json;
    }
  } catch {
    /* never break the app */
  }
  return headers;
}
