import { Router, type IRouter } from "express";
import { Pool } from "pg";
import { getAuth } from "@clerk/express";
import { getUncachableStripeClient } from "../stripeClient";
import {
  ensureUser, getEntitlements, getUserRow, recordAnalyticsEvent, setStripeCustomerId,
} from "../lib/entitlements";
import {
  BillingError, billingIdempotencyKey, billingReturnUrl, loadPremiumPrices,
  prepareCheckout, validateLivePrice, withBillingLock,
} from "../lib/billing";

export { PREMIUM_PRODUCT_NAME } from "../lib/billing";
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

function requireAuth(req: any, res: any, next: any) {
  const auth = getAuth(req);
  const userId = auth?.sessionClaims?.userId || auth?.userId;
  if (!userId) return res.status(401).json({ error: "Unauthorized" });
  req.userId = userId;
  next();
}

function getOrigin(): string {
  const domain = process.env.REPLIT_DOMAINS?.split(",")[0]?.trim();
  if (!domain) throw new BillingError(503, "Billing return URL is not configured.");
  return `https://${domain}`;
}

const defaultDependencies = {
  pool, ensureUser, getEntitlements, getUserRow, setStripeCustomerId,
  recordAnalyticsEvent, getStripe: getUncachableStripeClient, getOrigin,
};

/** Dependency injection exercises the real routes without Stripe or DB writes. */
export function createBillingRouter(deps: typeof defaultDependencies = defaultDependencies): IRouter {
  const router: IRouter = Router();
  const failure = (req: any, res: any, err: unknown, message: string) => {
    req.log?.error({ err }, message);
    return res.status(err instanceof BillingError ? err.status : 503)
      .json({ error: err instanceof BillingError ? err.message : message });
  };

  router.get("/config", async (req, res) => {
    try {
      const config = await loadPremiumPrices(deps.pool);
      const { productId: _monthlyProductId, ...monthly } = config.monthly;
      const { productId: _annualProductId, ...annual } = config.annual;
      res.json({ product: config.product, monthly, annual });
    } catch (err) {
      failure(req, res, err, "Failed to load billing config");
    }
  });

  // Contract remains { priceId, returnPath? }. Interval is an optional alternative,
  // and supplying both requires them to agree. No client plan/identity is used.
  router.post("/checkout", requireAuth, async (req: any, res) => {
    try {
      const { priceId, interval, returnPath } = req.body ?? {};
      if ((priceId !== undefined && typeof priceId !== "string") ||
          (interval !== undefined && !["monthly", "annual"].includes(interval)) ||
          (!priceId && !interval)) {
        throw new BillingError(400, "A valid Premium priceId or interval is required.");
      }
      const result = await withBillingLock(deps.pool, req.userId, async (client) => {
        await deps.ensureUser(req.userId);
        const entitlements = await deps.getEntitlements(req.userId);
        if (entitlements.isFounder) {
          throw new BillingError(403, "Founders have lifetime Premium and are never billed.");
        }
        if (entitlements.isPremium) {
          throw new BillingError(409, "You already have Premium access. Manage billing from Account.");
        }
        const config = await loadPremiumPrices(client);
        const selectedInterval = priceId
          ? priceId === config.monthly.priceId ? "monthly" : priceId === config.annual.priceId ? "annual" : null
          : interval as "monthly" | "annual";
        if (!selectedInterval || (interval && selectedInterval !== interval)) {
          throw new BillingError(400, "Unknown Premium price or mismatched billing interval.");
        }
        const selected = config[selectedInterval];
        const stripe = await deps.getStripe();
        await validateLivePrice(stripe, selected.priceId, selected.productId, selectedInterval);
        const origin = deps.getOrigin();
        const successUrl = billingReturnUrl(origin, returnPath, "success");
        const cancelUrl = billingReturnUrl(origin, returnPath, "cancelled");
        const user = await deps.getUserRow(req.userId);
        let customerId: string | null = user?.stripe_customer_id ?? null;
        if (!customerId) {
          const customer = await stripe.customers.create({
            metadata: { clerkUserId: req.userId },
          }, { idempotencyKey: billingIdempotencyKey("customer", req.userId) });
          customerId = customer.id;
          await deps.setStripeCustomerId(req.userId, customerId);
        }
        const { reusable, generation } = await prepareCheckout(stripe, customerId, selected.priceId);
        if (reusable) return { url: reusable.url };
        const session = await stripe.checkout.sessions.create({
          customer: customerId,
          mode: "subscription",
          line_items: [{ price: selected.priceId, quantity: 1 }],
          metadata: { clerkUserId: req.userId },
          subscription_data: { metadata: { clerkUserId: req.userId } },
          success_url: successUrl,
          cancel_url: cancelUrl,
        }, {
          idempotencyKey: billingIdempotencyKey("checkout", customerId, selected.priceId, generation),
        });
        if (!session.url || session.status !== "open") {
          throw new BillingError(409, "Checkout is no longer open. Refresh Account before trying again.");
        }
        await deps.recordAnalyticsEvent("checkout_started", req.userId, { priceId: selected.priceId });
        return { url: session.url };
      });
      return res.json(result);
    } catch (err) {
      return failure(req, res, err, "Failed to create checkout session");
    }
  });

  router.post("/portal", requireAuth, async (req: any, res) => {
    try {
      const user = await deps.getUserRow(req.userId);
      if (!user?.stripe_customer_id) throw new BillingError(400, "No billing account yet");
      const stripe = await deps.getStripe();
      const configs = [];
      for await (const config of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) {
        configs.push(config);
      }
      const tagged = configs.filter((config) => config.metadata?.app === "DraftIQu");
      const candidates = tagged.length ? tagged : configs.filter((config) => config.is_default);
      if (candidates.length !== 1) {
        throw new BillingError(503, "Billing portal is not configured. Contact support to enable subscription management.");
      }
      const session = await stripe.billingPortal.sessions.create({
        customer: user.stripe_customer_id,
        configuration: candidates[0].id,
        return_url: billingReturnUrl(deps.getOrigin(), req.body?.returnPath),
      });
      return res.json({ url: session.url });
    } catch (err) {
      return failure(req, res, err, "Failed to create portal session");
    }
  });

  router.get("/invoices", requireAuth, async (req: any, res) => {
    try {
      const user = await deps.getUserRow(req.userId);
      if (!user?.stripe_customer_id) return res.json({ invoices: [] });
      const stripe = await deps.getStripe();
      const invoices = await stripe.invoices.list({ customer: user.stripe_customer_id, limit: 12 });
      return res.json({
        invoices: invoices.data.map((inv) => ({
          id: inv.id, number: inv.number, status: inv.status,
          amountPaid: inv.amount_paid, amountDue: inv.amount_due, currency: inv.currency,
          created: inv.created ? new Date(inv.created * 1000).toISOString() : null,
          hostedInvoiceUrl: inv.hosted_invoice_url ?? null, invoicePdf: inv.invoice_pdf ?? null,
        })),
      });
    } catch (err) {
      return failure(req, res, err, "Failed to load invoices");
    }
  });
  return router;
}

export default createBillingRouter();