import { Router } from "express";
import { Pool } from "pg";
import { getAuth } from "@clerk/express";
import { getUncachableStripeClient } from "../stripeClient";
import {
  ensureUser,
  getEntitlements,
  getUserRow,
  recordAnalyticsEvent,
  setStripeCustomerId,
} from "../lib/entitlements";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const router = Router();

export const PREMIUM_PRODUCT_NAME = "DraftIQu Premium";

function requireAuth(req: any, res: any, next: any) {
  const auth = getAuth(req);
  const userId = auth?.sessionClaims?.userId || auth?.userId;
  if (!userId) return res.status(401).json({ error: "Unauthorized" });
  req.userId = userId;
  next();
}

/**
 * Canonical public origin for Stripe success/cancel/portal URLs. Derived from
 * the platform-managed REPLIT_DOMAINS env var — never from request headers,
 * which are client-controllable.
 */
function getOrigin(): string {
  const domain = process.env.REPLIT_DOMAINS?.split(",")[0]?.trim();
  if (!domain) {
    throw new Error("REPLIT_DOMAINS is not set; cannot build Stripe return URLs");
  }
  return `https://${domain}`;
}

function sanitizeReturnPath(p: unknown, fallback: string): string {
  if (typeof p === "string" && p.startsWith("/") && !p.startsWith("//")) {
    return p;
  }
  return fallback;
}

/**
 * GET /api/billing/config — public plan/price info for the pricing page.
 * Reads the synced stripe schema (no live Stripe API call).
 */
router.get("/config", async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT pr.id, pr.unit_amount, pr.currency,
              pr.recurring->>'interval' AS interval,
              COALESCE((pr.recurring->>'interval_count')::int, 1) AS interval_count
       FROM stripe.prices pr
       JOIN stripe.products p ON p.id = pr.product
       WHERE p.name LIKE $1 || '%' AND pr.active = true AND p.active = true`,
      [PREMIUM_PRODUCT_NAME],
    );
    // Normalize billing period to months so "every 12 months" and "yearly"
    // are both treated as annual.
    const months = (r: any) =>
      r.interval === "year" ? 12 * r.interval_count : r.interval === "month" ? r.interval_count : 0;
    const monthly = rows.find((r) => months(r) === 1) ?? null;
    const annual = rows.find((r) => months(r) === 12) ?? null;
    res.json({
      product: PREMIUM_PRODUCT_NAME,
      monthly: monthly
        ? { priceId: monthly.id, amount: Number(monthly.unit_amount), currency: monthly.currency }
        : null,
      annual: annual
        ? { priceId: annual.id, amount: Number(annual.unit_amount), currency: annual.currency }
        : null,
    });
  } catch (err) {
    console.error("[billing] config error:", err);
    res.status(500).json({ error: "Failed to load billing config" });
  }
});

/**
 * POST /api/billing/checkout — create a Stripe-hosted Checkout session.
 * Body: { priceId, returnPath?, email?, firstName?, lastName? }
 */
router.post("/checkout", requireAuth, async (req: any, res) => {
  try {
    const { priceId, returnPath, email, firstName, lastName } = req.body ?? {};
    if (!priceId || typeof priceId !== "string") {
      return res.status(400).json({ error: "priceId is required" });
    }

    await ensureUser(req.userId, email, firstName, lastName);
    const entitlements = await getEntitlements(req.userId);
    if (entitlements.isFounder) {
      return res
        .status(403)
        .json({ error: "Founders have lifetime Premium and are never billed." });
    }
    if (entitlements.isPremium) {
      return res.status(409).json({ error: "You already have an active Premium subscription." });
    }

    // Validate priceId belongs to our premium product
    const { rows: priceRows } = await pool.query(
      `SELECT pr.id FROM stripe.prices pr
       JOIN stripe.products p ON p.id = pr.product
       WHERE pr.id = $1 AND p.name LIKE $2 || '%' AND pr.active = true`,
      [priceId, PREMIUM_PRODUCT_NAME],
    );
    if (!priceRows.length) {
      return res.status(400).json({ error: "Unknown price" });
    }

    const stripe = await getUncachableStripeClient();
    const user = await getUserRow(req.userId);
    let customerId: string | null = user?.stripe_customer_id ?? null;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user?.email ?? email ?? undefined,
        metadata: { clerkUserId: req.userId },
      });
      customerId = customer.id;
      await setStripeCustomerId(req.userId, customerId);
    }

    const origin = getOrigin();
    const path = sanitizeReturnPath(returnPath, "/best-ball/account");
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: "subscription",
      line_items: [{ price: priceId, quantity: 1 }],
      metadata: { clerkUserId: req.userId },
      subscription_data: { metadata: { clerkUserId: req.userId } },
      success_url: `${origin}${path}?billing=success`,
      cancel_url: `${origin}${path}?billing=cancelled`,
      allow_promotion_codes: true,
    });

    await recordAnalyticsEvent("checkout_started", req.userId, { priceId });
    return res.json({ url: session.url });
  } catch (err) {
    console.error("[billing] checkout error:", err);
    return res.status(500).json({ error: "Failed to create checkout session" });
  }
});

/**
 * POST /api/billing/portal — create a Stripe Customer Portal session.
 * Body: { returnPath? }
 */
router.post("/portal", requireAuth, async (req: any, res) => {
  try {
    const user = await getUserRow(req.userId);
    if (!user?.stripe_customer_id) {
      return res.status(400).json({ error: "No billing account yet" });
    }
    const stripe = await getUncachableStripeClient();
    const origin = getOrigin();
    const path = sanitizeReturnPath(req.body?.returnPath, "/best-ball/account");
    const session = await stripe.billingPortal.sessions.create({
      customer: user.stripe_customer_id,
      return_url: `${origin}${path}`,
    });
    return res.json({ url: session.url });
  } catch (err) {
    console.error("[billing] portal error:", err);
    return res.status(500).json({ error: "Failed to create portal session" });
  }
});

/**
 * GET /api/billing/invoices — payment history for the account page.
 */
router.get("/invoices", requireAuth, async (req: any, res) => {
  try {
    const user = await getUserRow(req.userId);
    if (!user?.stripe_customer_id) {
      return res.json({ invoices: [] });
    }
    const stripe = await getUncachableStripeClient();
    const invoices = await stripe.invoices.list({
      customer: user.stripe_customer_id,
      limit: 12,
    });
    return res.json({
      invoices: invoices.data.map((inv) => ({
        id: inv.id,
        number: inv.number,
        status: inv.status,
        amountPaid: inv.amount_paid,
        amountDue: inv.amount_due,
        currency: inv.currency,
        created: inv.created ? new Date(inv.created * 1000).toISOString() : null,
        hostedInvoiceUrl: inv.hosted_invoice_url ?? null,
        invoicePdf: inv.invoice_pdf ?? null,
      })),
    });
  } catch (err) {
    console.error("[billing] invoices error:", err);
    return res.status(500).json({ error: "Failed to load invoices" });
  }
});

export default router;
