/**
 * Pure validation/normalization helpers for the anonymous analytics ingestion
 * envelope. Kept dependency-free so they can be unit tested in isolation.
 *
 * No PII: the anonymous_visitor_id is a random client UUID (not a
 * fingerprint). Attribution fields are free-form marketing tags that we cap in
 * length and (where noted) lowercase for consistent grouping.
 */

import {
  sanitizeTelemetryText,
  sanitizeTelemetryUrl,
  sanitizeTelemetryValue,
} from "@workspace/access/analytics-privacy";

/** Length caps for each attribution/context field. */
const CAPS = {
  event: 64,
  anonymousVisitorId: 64,
  sessionId: 64,
  source: 64,
  medium: 64,
  campaign: 128,
  content: 128,
  term: 128,
  landingPage: 512,
  tool: 48,
  referrerHost: 253, // max DNS hostname length
} as const;

/** Allowed account_state values (or null). */
export const ACCOUNT_STATES = ["guest", "free", "founder", "premium"] as const;
export type AccountState = (typeof ACCOUNT_STATES)[number];

export const EVENT_RE = /^[a-z0-9_.:-]+$/i;

/** Coerce to a trimmed, capped string; empty/non-string -> null. */
function clip(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t) return null;
  return sanitizeTelemetryText(t).slice(0, max) || null;
}

/** Same as clip() but lowercased (for grouping keys like source/medium). */
function clipLower(v: unknown, max: number): string | null {
  const c = clip(v, max);
  return c === null ? null : c.toLowerCase();
}

/** A short slug: lowercased, only [a-z0-9_-], capped. Invalid chars dropped. */
function clipSlug(v: unknown, max: number): string | null {
  const c = clipLower(v, max);
  if (c === null) return null;
  const slug = c.replace(/[^a-z0-9_-]/g, "");
  return slug || null;
}

/** Validate the event name (public, matches the existing me.ts contract). */
export function isValidEventName(event: unknown): event is string {
  return (
    typeof event === "string" &&
    event.length > 0 &&
    event.length <= CAPS.event &&
    EVENT_RE.test(event)
  );
}

export function normalizeAccountState(v: unknown): AccountState | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  return (ACCOUNT_STATES as readonly string[]).includes(s)
    ? (s as AccountState)
    : null;
}

/** Referrer host: strip scheme/path if a full URL slipped through, lowercase. */
export function normalizeReferrerHost(v: unknown): string | null {
  let raw = clipLower(v, CAPS.referrerHost);
  if (raw === null) return null;
  // If a full URL was supplied, keep just the hostname.
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/\//.test(raw)) {
    try {
      return new URL(raw, "https://telemetry.invalid").hostname || null;
    } catch {
      return null;
    }
  }
  // Drop any leftover path/port noise, keep host chars only.
  raw = raw.replace(/[^a-z0-9.:-]/g, "");
  return raw || null;
}

/** The normalized envelope columns written to analytics_events. */
export interface NormalizedEnvelope {
  anonymousVisitorId: string | null;
  sessionId: string | null;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  landingPage: string | null;
  tool: string | null;
  accountState: AccountState | null;
  referrerHost: string | null;
}

/**
 * Normalize the attribution/context part of an ingestion request body. Never
 * throws — every field defaults to null when absent or invalid. `event`/`props`
 * are handled separately by the caller.
 */
export function normalizeEnvelope(body: unknown): NormalizedEnvelope {
  const b = (body && typeof body === "object" ? body : {}) as Record<
    string,
    unknown
  >;
  return {
    anonymousVisitorId: clip(b.anonymousVisitorId, CAPS.anonymousVisitorId),
    sessionId: clip(b.sessionId, CAPS.sessionId),
    source: clipLower(b.source, CAPS.source),
    medium: clipLower(b.medium, CAPS.medium),
    campaign: clip(b.campaign, CAPS.campaign),
    content: clip(b.content, CAPS.content),
    term: clip(b.term, CAPS.term),
    landingPage: clip(sanitizeTelemetryUrl(b.landingPage), CAPS.landingPage),
    tool: clipSlug(b.tool, CAPS.tool),
    accountState: normalizeAccountState(b.accountState),
    referrerHost: normalizeReferrerHost(b.referrerHost),
  };
}

/**
 * Defensively read attribution/visitor context from request headers that the
 * client lib may attach (x-draftiqu-visitor: a bare visitor id;
 * x-draftiqu-attribution: a small JSON blob of the envelope fields). Absence
 * or malformed values are fine — everything falls back to null.
 */
const ATTRIBUTION_HEADER_MAX = 2048;

export function contextFromHeaders(
  headers: Record<string, unknown> | undefined,
): NormalizedEnvelope {
  const h = headers ?? {};
  const pick = (name: string): string | undefined => {
    const v = h[name];
    if (Array.isArray(v)) return typeof v[0] === "string" ? v[0] : undefined;
    return typeof v === "string" ? v : undefined;
  };

  let parsed: unknown = {};
  const attr = pick("x-draftiqu-attribution");
  if (attr && attr.length <= ATTRIBUTION_HEADER_MAX) {
    try {
      parsed = JSON.parse(attr);
    } catch {
      parsed = {};
    }
  }
  const env = normalizeEnvelope(parsed);

  // A dedicated visitor header wins if present.
  const visitor = clip(pick("x-draftiqu-visitor"), CAPS.anonymousVisitorId);
  if (visitor) env.anonymousVisitorId = visitor;

  return env;
}

/** Clamp free-form props to <= 2048 bytes of JSON, dropping arrays/scalars. */
export function normalizeProps(props: unknown): Record<string, unknown> {
  let safe: Record<string, unknown> =
    props && typeof props === "object" && !Array.isArray(props)
      ? (sanitizeTelemetryValue(props) as Record<string, unknown>)
      : {};
  if (JSON.stringify(safe).length > 2048) safe = { truncated: true };
  return safe;
}
