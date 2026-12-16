import type { CorsOptions } from "cors";

/**
 * Origins allowed to make credentialed cross-origin requests to the API.
 *
 * The API is normally called same-origin (root-relative `/api/...`), so this
 * list only matters when a browser sends an `Origin` header from another
 * site. Reflecting every origin with credentials enabled would let any
 * website make signed-in requests on a visitor's behalf.
 *
 * Allowed:
 *  - the production domains
 *  - the Replit deployment / dev domains for this app (REPLIT_DOMAINS,
 *    REPLIT_DEV_DOMAIN)
 *  - anything listed in CORS_ALLOWED_ORIGINS (comma separated origins)
 *  - localhost, outside production
 */
const PRODUCTION_ORIGINS = [
  "https://settheedge.app",
  "https://www.settheedge.app",
  "https://draftiqu.com",
  "https://www.draftiqu.com",
];

function splitList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const origins = new Set<string>(PRODUCTION_ORIGINS);
  for (const host of splitList(env.REPLIT_DOMAINS)) origins.add(`https://${host}`);
  for (const host of splitList(env.REPLIT_DEV_DOMAIN)) origins.add(`https://${host}`);
  for (const origin of splitList(env.CORS_ALLOWED_ORIGINS)) {
    origins.add(origin.replace(/\/+$/, ""));
  }
  return origins;
}

export function isOriginAllowed(
  origin: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  // No Origin header: same-origin navigation, curl, or server-to-server.
  // CORS does not apply, so there is nothing to allow or deny.
  if (!origin) return true;
  if (allowedOrigins(env).has(origin)) return true;
  if (env.NODE_ENV !== "production") {
    try {
      const { hostname } = new URL(origin);
      if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]") {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function corsOptions(env: NodeJS.ProcessEnv = process.env): CorsOptions {
  return {
    credentials: true,
    // Disallowed origins simply get no CORS headers; the browser then blocks
    // the cross-site read. We do not error, so same-origin traffic that
    // happens to carry an Origin header from an allowed host is unaffected.
    origin(origin, callback) {
      callback(null, isOriginAllowed(origin, env));
    },
  };
}
