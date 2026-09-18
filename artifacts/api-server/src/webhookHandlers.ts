import { getStripeSync } from "./stripeClient";
import { reconcileCustomer } from "./lib/entitlements";
import { logger } from "./lib/logger";

/** Event types that carry a customer whose subscription state we mirror. */
const RECONCILE_EVENTS = new Set([
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "checkout.session.expired",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_succeeded",
  "invoice.payment_failed",
]);

export class WebhookHandlers {
  static async processWebhook(
    payload: Buffer,
    signature: string,
    dependencies = { getStripeSync, reconcileCustomer },
  ): Promise<void> {
    if (!Buffer.isBuffer(payload)) {
      throw new Error(
        "STRIPE WEBHOOK ERROR: Payload must be a Buffer. " +
          "Received type: " +
          typeof payload +
          ". This usually means express.json() parsed the body before reaching this handler. " +
          "FIX: Ensure webhook route is registered BEFORE app.use(express.json()).",
      );
    }
    if (typeof signature !== "string" || !signature.trim()) {
      throw new Error("Missing Stripe webhook signature");
    }

    // stripe-replit-sync verifies the signature and mirrors the object into
    // the stripe schema first — reconciliation below reads the synced tables.
    const sync = await dependencies.getStripeSync();
    await sync.processWebhook(payload, signature);

    // Then link the Stripe customer to its Clerk user and refresh the cached
    // subscription snapshot. The payload is trusted here only because
    // processWebhook above already verified the signature (it throws on
    // mismatch).
    try {
      const event = JSON.parse(payload.toString("utf8"));
      if (!RECONCILE_EVENTS.has(event?.type)) return;
      const obj = event.data?.object ?? {};
      const customerId: string | null =
        typeof obj.customer === "string" ? obj.customer : (obj.customer?.id ?? null);
      const clerkUserIdHint: string | null =
        obj.metadata?.clerkUserId ?? obj.subscription_details?.metadata?.clerkUserId ??
        obj.parent?.subscription_details?.metadata?.clerkUserId ?? null;
      if (customerId) {
        await dependencies.reconcileCustomer(customerId, clerkUserIdHint);
      }
    } catch (err) {
      // Never fail the webhook over reconciliation — sync already succeeded
      // and entitlements self-heal on the next read.
      logger.warn({ err }, "stripe webhook reconciliation failed");
    }
  }
}
