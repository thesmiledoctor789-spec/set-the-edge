import { Router } from "express";
import { getAuth } from "@clerk/express";
import {
  ensureUser,
  getEntitlements,
  recordAnalyticsEvent,
} from "../lib/entitlements";

const router = Router();

// Simple in-memory rate limiter for the anonymous analytics endpoint.
const RATE_LIMIT = 60; // events per minute per client
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function analyticsRateLimited(key: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    if (rateBuckets.size > 10_000) rateBuckets.clear();
    rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  bucket.count += 1;
  return bucket.count > RATE_LIMIT;
}

function requireAuth(req: any, res: any, next: any) {
  const auth = getAuth(req);
  const userId = auth?.sessionClaims?.userId || auth?.userId;
  if (!userId) return res.status(401).json({ error: "Unauthorized" });
  req.userId = userId;
  next();
}

/**
 * GET /api/me/entitlements — the single source of truth for plan/premium
 * state. Upserts the user on every call so the Founder grant happens on the
 * first authenticated touch. Optional query params email/firstName/lastName
 * let clients enrich the user record.
 */
router.get("/entitlements", requireAuth, async (req: any, res) => {
  try {
    const { email, firstName, lastName } = req.query as Record<
      string,
      string | undefined
    >;
    await ensureUser(req.userId, email, firstName, lastName);
    const entitlements = await getEntitlements(req.userId);
    res.json(entitlements);
  } catch (err) {
    console.error("[me] entitlements error:", err);
    res.status(500).json({ error: "Failed to load entitlements" });
  }
});

/**
 * POST /api/me/analytics — provider-agnostic analytics collection endpoint.
 * Auth optional (marketing pages fire events for guests too).
 */
router.post("/analytics", async (req: any, res) => {
  try {
    const auth = getAuth(req);
    const userId =
      (auth?.sessionClaims?.userId as string | undefined) ||
      auth?.userId ||
      null;
    const { event, props } = req.body ?? {};
    if (
      !event ||
      typeof event !== "string" ||
      event.length > 64 ||
      !/^[a-z0-9_.:-]+$/i.test(event)
    ) {
      return res.status(400).json({ error: "Invalid event" });
    }
    const rateKey =
      userId || (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.ip || "anon";
    if (analyticsRateLimited(String(rateKey))) {
      return res.status(429).json({ error: "Too many events" });
    }
    let safeProps =
      props && typeof props === "object" && !Array.isArray(props) ? props : {};
    if (JSON.stringify(safeProps).length > 2048) safeProps = { truncated: true };
    await recordAnalyticsEvent(event, userId, safeProps);
    return res.json({ ok: true });
  } catch (err) {
    console.error("[me] analytics error:", err);
    return res.status(500).json({ error: "Failed to record event" });
  }
});

export default router;
