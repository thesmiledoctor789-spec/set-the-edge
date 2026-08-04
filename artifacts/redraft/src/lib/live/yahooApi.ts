// Yahoo Fantasy API client — talks to the api-server's OAuth proxy
// (same-origin /api/yahoo), which holds the tokens server-side.
//
// Also home to the small parsing helpers for Yahoo's idiosyncratic JSON:
// collections are objects keyed "0","1",... plus "count", and entities are
// arrays of partial objects (sometimes nested arrays) that must be merged.

const YAHOO_API_BASE = "/api/yahoo";

export class YahooAuthError extends Error {
  constructor(message = "Not signed in to Yahoo") {
    super(message);
    this.name = "YahooAuthError";
  }
}

export interface YahooStatus {
  configured: boolean;
  authorized: boolean;
}

export async function yahooStatus(): Promise<YahooStatus> {
  const res = await fetch(`${YAHOO_API_BASE}/status`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error(`Yahoo status check failed (${res.status})`);
  return (await res.json()) as YahooStatus;
}

export function yahooLoginUrl(returnTo: string): string {
  return `${YAHOO_API_BASE}/login?returnTo=${encodeURIComponent(returnTo)}`;
}

export async function yahooLogout(): Promise<void> {
  await fetch(`${YAHOO_API_BASE}/logout`, {
    method: "POST",
    credentials: "include",
  });
}

/** GET a Fantasy API resource path via the server proxy, JSON-parsed. */
export async function yahooFetch(path: string): Promise<unknown> {
  const res = await fetch(
    `${YAHOO_API_BASE}/fantasy?path=${encodeURIComponent(path)}`,
    { credentials: "include" },
  );
  if (res.status === 401) {
    throw new YahooAuthError("Yahoo sign-in required or expired.");
  }
  if (!res.ok) throw new Error(`Yahoo API ${res.status} on ${path}`);
  return await res.json();
}

// ── Yahoo JSON shape helpers ───────────────────────────────────────────────────

/** Merge a Yahoo entity (array of partial objects, possibly nested arrays)
 *  into a single flat object. Non-objects merge to nothing. */
export function yEnt(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) {
    const out: Record<string, unknown> = {};
    for (const item of value) Object.assign(out, yEnt(item));
    return out;
  }
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

/** Items of a Yahoo collection: `{ "0": { <key>: ... }, "1": ..., count }`. */
export function yCol(container: unknown, key: string): unknown[] {
  if (!container || typeof container !== "object") return [];
  const out: unknown[] = [];
  for (const [k, v] of Object.entries(container as Record<string, unknown>)) {
    if (!/^\d+$/.test(k)) continue;
    const inner = (v as Record<string, unknown> | null)?.[key];
    if (inner !== undefined) out.push(inner);
  }
  return out;
}

/** Yahoo "lists" appear either as real JSON arrays of `{ <key>: ... }`
 *  wrappers or as numeric-keyed collection objects — normalize both. */
export function yList(container: unknown, key: string): unknown[] {
  if (Array.isArray(container)) {
    return container.map((item) => {
      const wrapped = (item as Record<string, unknown> | null)?.[key];
      return wrapped !== undefined ? wrapped : item;
    });
  }
  return yCol(container, key);
}

export function yNum(value: unknown): number {
  const n = typeof value === "string" ? parseFloat(value) : Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function yStr(value: unknown): string {
  return typeof value === "string" ? value : String(value ?? "");
}
