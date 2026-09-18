/**
 * Telemetry-copy boundary. No browser, Clerk, transport or routing dependencies.
 * Clerk's installed shared package uses __clerk_* (including db_jwt in hashes),
 * redirect_url, and sign_{in,up}_{force,fallback}_redirect_url.
 */
const MAX_LENGTH = 32_768;
const MAX_DEPTH = 12;
const REDACTED = "[REDACTED]";

function decode(value: string): string | null {
  let result = value;
  for (let i = 0; i < 8; i++) {
    if (!result.includes("%")) return result;
    // A valid %25 can represent a literal percent (e.g. UTM "50% off").
    // Do not mistake that for a second encoding layer.
    if (i > 0 && !/%[0-9a-f]{2}/i.test(result)) return result;
    try {
      const next = decodeURIComponent(result);
      if (next === result) return result;
      result = next;
    } catch {
      return null;
    }
  }
  return result.includes("%") ? null : result;
}

function credentialKey(key: string, query: boolean): boolean {
  const decoded = decode(key);
  if (decoded === null) return true;
  if (/[?&#=]/.test(decoded)) return true;
  const name = decoded.toLowerCase().replace(/[^a-z0-9]/g, "");
  return name.startsWith("clerk") ||
    /^(?:session|sessionid|sessiontoken|sessionjwt|sessionkey|clientjwt|clienttoken|clientsecret|auth|authentication|authorization|proxyauthorization|cookie|setcookie|password|passwd|secret|credentials|apikey|token|accesstoken|refreshtoken|idtoken|authtoken|bearer|bearertoken|oauthtoken|oauthtokensecret|oauthverifier|csrf|csrftoken|xsrf|xsrftoken|jwt|ticket|invitationtoken|authcode|authorizationcode|oauthcode|oauthstate|codeverifier|codechallenge|nonce|samlresponse|samlrequest|relaystate)$/.test(name) ||
    /^(?:(?:after)?(?:signin|signup|signout)|oauth|auth)?(?:force|fallback)?(?:redirect|callback)(?:url|uri|to|target|path|destination)?$/.test(name) ||
    /^(?:returnto|returnurl|returnuri|continueurl|nexturl)$/.test(name) ||
    (query && /^(?:code|state)$/.test(name));
}

function looksLikeUrl(value: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:\/\/|\/\/|\/|\?|#)/i.test(value) ||
    /[?#][^\s]*=/.test(value) ||
    /^[^\s=&]+=[^\s]*(?:&|$)/.test(value) ||
    /[&;][^\s=&;]+=/.test(value) ||
    /%(?:25)*(?:2f|3f|23|3d|26)/i.test(value);
}

function cleanQuery(query: string, depth: number): string {
  if (depth > MAX_DEPTH) return "";
  return query.split(/[&;]/).flatMap((part) => {
    if (!part) return [];
    const equals = part.indexOf("=");
    if (equals < 0) {
      const decoded = decode(part);
      if (decoded === null) return [];
      if (decoded !== part && /[=&;]/.test(decoded)) {
        return [cleanQuery(decoded, depth + 1)].filter(Boolean);
      }
    }
    const key = equals < 0 ? part : part.slice(0, equals);
    if (credentialKey(key.replace(/\+/g, " "), true)) return [];
    if (equals < 0) return [part];
    const raw = part.slice(equals + 1);
    const decoded = decode(raw.replace(/\+/g, " "));
    if (decoded === null) return [];
    const cleaned = cleanText(decoded, depth + 1);
    return [cleaned === decoded ? part : `${key}=${encodeURIComponent(cleaned)}`];
  }).join("&");
}

function cleanUrl(input: string, depth: number): string | null {
  if (depth > MAX_DEPTH || input.length > MAX_LENGTH) return null;
  const value = input.trim();
  // Encoded whole URLs/query fragments occur inside ref/UTM and error messages.
  const decoded = decode(value);
  if (decoded === null) return null;
  const head = value.split(/[?=#]/, 1)[0];
  const decodedHead = decode(head) ?? "";
  const encodedStructure = /[?=#]/.test(decodedHead) ||
    (!/^(?:https?:\/\/|\/)/i.test(value) && /^(?:https?:\/\/|\/)/i.test(decoded));
  if (decoded !== value && encodedStructure) {
    return cleanUrl(decoded, depth + 1);
  }
  if (/\s/.test(value)) return null;
  let hash = "";
  let base = value;
  const hashAt = base.indexOf("#");
  if (hashAt >= 0) {
    const fragment = base.slice(hashAt + 1);
    base = base.slice(0, hashAt);
    const decodedFragment = decode(fragment);
    if (decodedFragment === null) return null;
    // Clerk also supports __clerk_db_jwt[JWT], not only key=value hashes.
    if (!/(?:__clerk|__session)/i.test(decodedFragment)) {
      const safe = cleanUrl(decodedFragment, depth + 1);
      if (safe) hash = `#${safe}`;
    }
  }
  const queryAt = base.indexOf("?");
  if (queryAt >= 0) {
    const query = cleanQuery(base.slice(queryAt + 1), depth);
    base = base.slice(0, queryAt) + (query ? `?${query}` : "");
  } else if (/^[^/=?#]+=[\s\S]*$/.test(base)) {
    base = cleanQuery(base, depth);
  }
  // Remove userinfo without normalizing ordinary paths or parameter encoding.
  base = base.replace(/^([a-z][a-z0-9+.-]*:\/\/|\/\/)[^/?#]*@/i, "$1");
  // Reject unsupported/malformed absolute URLs instead of echoing credentials.
  if (/^[a-z][a-z0-9+.-]*:/i.test(base)) {
    try {
      if (!/^https?:\/\//i.test(base)) return null;
      const parsed = new URL(base);
      if (!["http:", "https:"].includes(parsed.protocol)) return null;
    } catch {
      return null;
    }
  }
  if (/(?:__clerk|__session)[[\]=]/i.test(decode(base) ?? "")) return null;
  return base + hash;
}

/** Retains navigation context; returns null when a safe URL cannot be obtained. */
export function sanitizeTelemetryUrl(input: unknown): string | null {
  return typeof input === "string" ? cleanUrl(input, 0) : null;
}

function cleanText(input: string, depth: number): string {
  if (depth > MAX_DEPTH || input.length > MAX_LENGTH) return REDACTED;
  return input.replace(/[^\s"'<>`]+/g, (raw) => {
    const [, prefix = "", token = raw, suffix = ""] =
      raw.match(/^([([{]*)(.*?)([)\]},.!]*)$/) ?? [];
    const decoded = decode(token);
    if (looksLikeUrl(token) || (decoded !== null && looksLikeUrl(decoded))) {
      return prefix + (cleanUrl(token, depth + 1) ?? REDACTED) + suffix;
    }
    if (/(?:__clerk|__session)[[\]=]/i.test(decoded ?? token)) return REDACTED;
    return raw;
  });
}

/** Redacts embedded URL/query copies, leaving ordinary error prose intact. */
export function sanitizeTelemetryText(input: string): string {
  return cleanText(input, 0);
}

/**
 * Bounded, cycle-safe JSON-like clone. Explicit credential/redirect fields are
 * omitted; ordinary code/state enums remain. Only a root analytics UUID
 * sessionId is exempt from credential-field removal.
 */
export function sanitizeTelemetryValue(input: unknown): unknown {
  const ancestors = new WeakSet<object>();
  let remaining = 10_000;
  function visit(value: unknown, depth: number): unknown {
    if (--remaining < 0 || depth > MAX_DEPTH) return null;
    if (typeof value === "string") return cleanText(value, 0);
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "object") return null;
    if (ancestors.has(value)) return null;
    ancestors.add(value);
    try {
      if (Array.isArray(value)) return value.slice(0, 10_000).map((v) => visit(v, depth + 1));
      const output: Record<string, unknown> = {};
      for (const key of Object.keys(value).slice(0, 10_000)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!descriptor || !("value" in descriptor)) continue;
        const item = descriptor.value;
        const analyticsSession = depth === 0 && key === "sessionId" &&
          typeof item === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item);
        if (credentialKey(key, false) && !analyticsSession) continue;
        if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
        output[key] = visit(item, depth + 1);
        if (remaining < 0) break;
      }
      return output;
    } finally {
      ancestors.delete(value);
    }
  }
  return visit(input, 0);
}