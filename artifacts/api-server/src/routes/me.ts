import { Router } from "express";
import { getAuth } from "@clerk/express";
import {
  ensureUser,
  getUserEntitlements,
  recordAnalyticsEvent,
} from "../lib/entitlements";
import { publicFeatureAccess } from "../lib/publicEntitlements";
import {
  contextFromHeaders,
  isValidEventName,
  normalizeEnvelope,
  normalizeProps,
} from "../lib/analyticsEnvelope";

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
 * state. Upserts the user using verified Clerk account creation time for
 * Founder eligibility. Optional query params email/firstName/lastName
 * let clients enrich the user record.
 */
router.get("/entitlements", requireAuth, async (req: any, res) => {
  try {
    const { email, firstName, lastName } = req.query as Record<
      string,
      string | undefined
    >;
    // Best-effort attribution for the account_created event on first sign-in.
    const ctx = contextFromHeaders(req.headers);
    await ensureUser(req.userId, email, firstName, lastName, ctx);
    const entitlements = await getUserEntitlements(req.userId);
    const {
      stripeCustomerId: _stripeCustomerId,
      stripeSubscriptionId: _stripeSubscriptionId,
      ...safeEntitlements
    } = entitlements;
    res.json({
      authenticated: true,
      ...safeEntitlements,
      features: publicFeatureAccess(entitlements.features),
    });
  } catch (err) {
    req.log?.error({ err }, "me entitlements unavailable");
    res.status(503).json({ error: "Entitlements unavailable" });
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
    const body = req.body ?? {};
    const { event, props } = body;
    if (!isValidEventName(event)) {
      return res.status(400).json({ error: "Invalid event" });
    }
    // Accepts both the legacy { event, props } payload and the full envelope;
    // absent envelope fields normalize to null, so old clients keep working.
    const ctx = normalizeEnvelope(body);
    // Rate-limit key: verified user id first, then the trusted last-hop IP
    // (req.ip, resolved via Express "trust proxy" — not spoofable XFF), then
    // the anonymous visitor id as a secondary fallback.
    const rateKey = userId || req.ip || ctx.anonymousVisitorId || "anon";
    if (analyticsRateLimited(String(rateKey))) {
      return res.status(429).json({ error: "Too many events" });
    }
    const safeProps = normalizeProps(props);
    await recordAnalyticsEvent(event, userId, safeProps, ctx);
    return res.json({ ok: true });
  } catch (err) {
    req.log?.error({ err }, "analytics event failed");
    return res.status(500).json({ error: "Failed to record event" });
  }
});

export default router;
