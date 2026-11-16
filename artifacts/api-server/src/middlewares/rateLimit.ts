import type { NextFunction, Request, Response } from "express";
import { getAuth } from "@clerk/express";

/**
 * Small in-memory fixed-window rate limiter.
 *
 * The API runs as a single process, so an in-memory map is sufficient and
 * avoids a new dependency. Signed-in callers are keyed by Clerk user id;
 * anonymous callers by IP (`trust proxy` is set, so req.ip is the proxy hop
 * rather than a spoofable X-Forwarded-For value).
 */
export interface RateLimitOptions {
  /** Bucket name, so different limiters never share counters. */
  name: string;
  windowMs: number;
  max: number;
  /** Return true to skip limiting for a request. */
  skip?: (req: Request) => boolean;
  now?: () => number;
}

interface Counter {
  count: number;
  resetAt: number;
}

const MAX_TRACKED_KEYS = 20_000;

function callerKey(req: Request): string {
  try {
    const auth = getAuth(req);
    if (auth?.userId) return `u:${auth.userId}`;
  } catch {
    // Clerk middleware not mounted (tests) — fall through to IP.
  }
  return `ip:${req.ip ?? req.socket?.remoteAddress ?? "unknown"}`;
}

export function rateLimit(options: RateLimitOptions) {
  const counters = new Map<string, Counter>();
  const now = options.now ?? Date.now;

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction) {
    if (options.skip?.(req)) return next();

    const current = now();
    const key = `${options.name}:${callerKey(req)}`;
    let counter = counters.get(key);
    if (!counter || counter.resetAt <= current) {
      counter = { count: 0, resetAt: current + options.windowMs };
      counters.set(key, counter);
      if (counters.size > MAX_TRACKED_KEYS) {
        for (const [k, v] of counters) {
          if (v.resetAt <= current) counters.delete(k);
        }
      }
    }
    counter.count += 1;

    const remaining = Math.max(0, options.max - counter.count);
    res.setHeader("RateLimit-Limit", String(options.max));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(Math.ceil((counter.resetAt - current) / 1000)));

    if (counter.count > options.max) {
      const retryAfter = Math.max(1, Math.ceil((counter.resetAt - current) / 1000));
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({
        error: "Too many requests. Please slow down and try again shortly.",
        code: "RATE_LIMITED",
        retryAfterSeconds: retryAfter,
      });
      return;
    }
    next();
  };
}

/** Broad ceiling for the whole API: generous enough for live drafting. */
export const generalApiLimiter = rateLimit({
  name: "api",
  windowMs: 60_000,
  max: 600,
  skip: (req) => req.path === "/health" || req.path === "/healthz",
});

/**
 * Tighter limit for requests that fan out to third-party providers
 * (league import and sync call Sleeper and market-value sources).
 */
export const providerWriteLimiter = rateLimit({
  name: "league-write",
  windowMs: 60_000,
  max: 30,
  skip: (req) => req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS",
});

/** Checkout / portal session creation. */
export const billingWriteLimiter = rateLimit({
  name: "billing-write",
  windowMs: 60_000,
  max: 10,
  skip: (req) => req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS",
});
