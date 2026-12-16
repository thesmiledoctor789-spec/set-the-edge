/**
 * Attribution: parse UTM params / ref codes from the URL on init, otherwise
 * classify the document referrer host. First-touch is written once and never
 * overwritten; last-touch updates whenever a NEW session arrives with a source
 * that is not a "direct continuation" of the previous session.
 *
 * All values are stored under a single shared localStorage key so every
 * Set the Edge artifact (same origin, different base paths) shares attribution.
 */

import { sanitizeTelemetryUrl, sanitizeTelemetryValue } from "./privacy";

export const ATTRIBUTION_KEY = "draftiqu.attribution.v1";

/** Canonical referral sources produced by {@link classifyReferrer}. */
export type ReferralSource =
  | "google"
  | "bing"
  | "youtube"
  | "tiktok"
  | "facebook"
  | "instagram"
  | "x"
  | "reddit"
  | "referral"
  | "direct"
  | "unknown";

export interface TouchAttribution {
  source: string;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  ref: string | null;
  landingPage: string | null;
  ts: number;
}

export interface AttributionState {
  firstTouch: TouchAttribution | null;
  lastTouch: TouchAttribution | null;
}

/**
 * Map a referrer host to a canonical source. Returns "direct" for an empty
 * referrer, "unknown" for a malformed one, a known engine/social name, or a
 * generic "referral" for any other external host.
 */
export function classifyReferrer(referrer: string): ReferralSource {
  if (!referrer) return "direct";
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return "unknown";
  }
  if (!host) return "unknown";
  // Strip a leading "www." for matching.
  const h = host.replace(/^www\./, "");

  const contains = (needle: string) => h === needle || h.endsWith(`.${needle}`) || h.includes(needle);

  if (contains("google.")) return "google";
  if (contains("bing.")) return "bing";
  if (contains("youtube.") || h === "youtu.be") return "youtube";
  if (contains("tiktok.")) return "tiktok";
  if (contains("facebook.") || h === "fb.com" || contains("fb.me")) return "facebook";
  if (contains("instagram.")) return "instagram";
  if (contains("twitter.") || h === "x.com" || h.endsWith(".x.com") || h === "t.co")
    return "x";
  if (contains("reddit.")) return "reddit";
  return "referral";
}

export interface ParsedAttribution {
  source: string;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  ref: string | null;
}

/**
 * Parse attribution from a query string + referrer. UTM params win; a `ref=`
 * invite link is treated as source "referral" with the ref code preserved;
 * otherwise the referrer host is classified.
 */
export function parseAttribution(search: string, referrer: string): ParsedAttribution {
  const params = new URLSearchParams(sanitizeTelemetryUrl(search || "") ?? "");
  const utmSource = params.get("utm_source");
  const utmMedium = params.get("utm_medium");
  const utmCampaign = params.get("utm_campaign");
  const utmContent = params.get("utm_content");
  const utmTerm = params.get("utm_term");
  const ref = params.get("ref");

  if (utmSource) {
    return {
      source: utmSource,
      medium: utmMedium,
      campaign: utmCampaign,
      content: utmContent,
      term: utmTerm,
      ref: ref ?? null,
    };
  }

  if (ref) {
    return {
      source: "referral",
      medium: "invite",
      campaign: utmCampaign,
      content: utmContent,
      term: utmTerm,
      ref,
    };
  }

  return {
    source: classifyReferrer(referrer),
    medium: null,
    campaign: null,
    content: null,
    term: null,
    ref: null,
  };
}

function readState(storage: Storage): AttributionState {
  try {
    const raw = storage.getItem(ATTRIBUTION_KEY);
    if (!raw) return { firstTouch: null, lastTouch: null };
    const parsed = sanitizeTelemetryValue(JSON.parse(raw)) as AttributionState | null;
    const state = {
      firstTouch: parsed?.firstTouch ?? null,
      lastTouch: parsed?.lastTouch ?? null,
    };
    // Repair only our attribution key, keeping identities and touch timestamps.
    if (JSON.stringify(state) !== raw) writeState(storage, state);
    return state;
  } catch {
    // Corrupt legacy attribution is not usable, and may still contain secrets.
    writeState(storage, { firstTouch: null, lastTouch: null });
    return { firstTouch: null, lastTouch: null };
  }
}

function writeState(storage: Storage, state: AttributionState): void {
  try {
    storage.setItem(ATTRIBUTION_KEY, JSON.stringify(sanitizeTelemetryValue(state)));
  } catch {
    /* storage may be unavailable */
  }
}

/**
 * Apply an attribution touch to persisted state.
 *
 * - First-touch is written exactly once and never overwritten.
 * - Last-touch is updated only when a NEW session begins and the incoming
 *   source is not a "direct continuation" (i.e. not a bare `direct` visit that
 *   would clobber a meaningful earlier source). A genuinely new source — even
 *   `direct` arriving with UTM params — updates last-touch.
 *
 * Returns the resulting state (also persisted to storage).
 */
export function applyTouch(
  storage: Storage,
  parsed: ParsedAttribution,
  opts: { isNewSession: boolean; landingPage: string | null; ts: number },
): AttributionState {
  const state = readState(storage);

  const touch = sanitizeTelemetryValue({
    source: parsed.source,
    medium: parsed.medium,
    campaign: parsed.campaign,
    content: parsed.content,
    term: parsed.term,
    ref: parsed.ref,
    landingPage: sanitizeTelemetryUrl(opts.landingPage),
    ts: opts.ts,
  }) as TouchAttribution;

  // First touch: write once, never overwrite.
  if (!state.firstTouch) {
    state.firstTouch = touch;
  }

  // A "direct continuation" is a plain direct hit with no UTM/ref info. When
  // an already-attributed visitor returns directly, we keep their prior
  // last-touch rather than downgrading it to "direct".
  const isDirectContinuation =
    parsed.source === "direct" && !parsed.medium && !parsed.campaign && !parsed.ref;

  if (opts.isNewSession && !(isDirectContinuation && state.lastTouch)) {
    state.lastTouch = touch;
  } else if (!state.lastTouch) {
    // Ensure last-touch always has a value on the very first visit.
    state.lastTouch = touch;
  }

  writeState(storage, state);
  return state;
}

/** Read the currently persisted attribution state. */
export function getAttribution(storage: Storage): AttributionState {
  return readState(storage);
}
