/**
 * Development-only verification of the real Stripe -> managed webhook ->
 * mirrored database -> cached user -> entitlement lifecycle.
 *
 * This script intentionally creates billable Stripe test-mode objects. It must
 * only be run manually while the development API (and its webhook) is running.
 */
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { Pool } from "pg";

const API_SOURCE = "../../artifacts/api-server/src";
const POLL_MS = 2_000;
const WAIT_MS = 90_000;
const clerkUserId = `user_stripe_lifecycle_${randomUUID().replaceAll("-", "")}`;
const email = `${clerkUserId}@example.invalid`;

type Interval = "monthly" | "annual";
type Prices = {
  productId: string;
  monthly: { priceId: string; amount: number; currency: string };
  annual: { priceId: string; amount: number; currency: string };
};

type CachedState = {
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  current_period_end: Date | string | null;
  cancel_at_period_end: boolean;
  plan: string;
  mirror_status: string | null;
  mirror_cancel_at_period_end: boolean | null;
};

type EntitlementSnapshot = {
  plan: string;
  isPremium: boolean;
  subscriptionStatus: string | null;
  subscriptionInterval: Interval | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
};

type GetEntitlements = (userId: string) => Promise<EntitlementSnapshot>;

function status(message: string): void {
  console.log(`[premium-lifecycle] ${message}`);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function waitFor<T>(
  label: string,
  check: () => Promise<T | null>,
): Promise<T> {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    const value = await check();
    if (value !== null) return value;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error(`Timed out after ${WAIT_MS / 1_000}s waiting for ${label}`);
}

async function cachedState(pool: Pool, subscriptionId: string): Promise<CachedState | null> {
  const { rows } = await pool.query<CachedState>(
    `SELECT u.stripe_customer_id, u.stripe_subscription_id,
            u.subscription_status, u.current_period_end,
            u.cancel_at_period_end, u.plan,
            s.status AS mirror_status,
            s.cancel_at_period_end AS mirror_cancel_at_period_end
       FROM public.users u
       LEFT JOIN stripe.subscriptions s ON s.id = $2
      WHERE u.clerk_user_id = $1
      LIMIT 1`,
    [clerkUserId, subscriptionId],
  );
  return rows[0] ?? null;
}

function isTerminal(statusValue: Stripe.Subscription.Status): boolean {
  return statusValue === "canceled" || statusValue === "incomplete_expired";
}

async function main(): Promise<void> {
  // These checks precede every database or Stripe write in this process.
  assert(!process.env.REPLIT_DEPLOYMENT, "Refusing to run in a Replit deployment");
  assert(process.env.NODE_ENV !== "production", "Refusing to run with NODE_ENV=production");
  assert(process.env.DATABASE_URL, "DATABASE_URL is required");

  const stripeClientModuleUrl = new URL(
    `${API_SOURCE}/stripeClient.ts`,
    import.meta.url,
  ).href;
  const stripeClientModule = await import(stripeClientModuleUrl) as {
    getStripeKeyMode(): Promise<"live" | "test">;
    getUncachableStripeClient(): Promise<Stripe>;
  };
  const mode = await stripeClientModule.getStripeKeyMode();
  assert(mode === "test", "Refusing to write: the connected Stripe key is not test mode");

  const stripe = await stripeClientModule.getUncachableStripeClient();
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const customerIds = new Set<string>();
  const subscriptionIds = new Set<string>();

  try {
    const billingModuleUrl = new URL(`${API_SOURCE}/lib/billing.ts`, import.meta.url).href;
    const billing = await import(billingModuleUrl) as {
      loadPremiumPrices(database: Pick<Pool, "query">): Promise<Prices>;
    };
    const prices = await billing.loadPremiumPrices(pool);

    for (const interval of ["monthly", "annual"] as const) {
      const selected = prices[interval];
      const price = await stripe.prices.retrieve(selected.priceId, { expand: ["product"] });
      const product = price.product;
      const expectedAmount = interval === "monthly" ? 1_200 : 6_000;
      const expectedStripeInterval = interval === "monthly" ? "month" : "year";
      assert(!price.livemode, `${interval} price is live-mode`);
      assert(typeof product !== "string" && !product.deleted, `${interval} product is unavailable`);
      assert(!product.livemode, `${interval} product is live-mode`);
      assert(product.id === prices.productId, `${interval} price has the wrong product`);
      assert(product.name === "DraftIQu Premium", `${interval} product name is wrong`);
      assert(price.active && product.active, `${interval} catalog entry is inactive`);
      assert(price.currency === "usd", `${interval} price currency is wrong`);
      assert(price.unit_amount === expectedAmount, `${interval} price amount is wrong`);
      assert(selected.amount === expectedAmount && selected.currency === "usd",
        `${interval} mirrored price selection is wrong`);
      assert(price.billing_scheme === "per_unit", `${interval} billing scheme is wrong`);
      assert(price.recurring?.usage_type === "licensed", `${interval} usage type is wrong`);
      assert(price.recurring?.interval === expectedStripeInterval &&
        (price.recurring.interval_count ?? 1) === 1, `${interval} recurrence is wrong`);
    }
    status("SAFE: development runtime, test key, and exact test catalog verified");

    // Minimal application fixture. A UUID-backed Clerk-shaped id guarantees this
    // run cannot update an existing user.
    await pool.query(
      `INSERT INTO public.users (clerk_user_id, email)
       VALUES ($1, $2)`,
      [clerkUserId, email],
    );

    const customer = await stripe.customers.create({
      email,
      metadata: { clerkUserId },
      description: "DraftIQu disposable premium lifecycle verification",
    });
    assert(!customer.livemode, "Created customer unexpectedly belongs to live mode");
    customerIds.add(customer.id);

    const paymentMethod = await stripe.paymentMethods.attach("pm_card_visa", {
      customer: customer.id,
    });
    await stripe.customers.update(customer.id, {
      invoice_settings: { default_payment_method: paymentMethod.id },
    });

    // Discover the application's portal configuration by its existing metadata.
    // Do not assume a configuration id and do not print the resulting session URL.
    const portalConfigs: Stripe.BillingPortal.Configuration[] = [];
    for await (const config of stripe.billingPortal.configurations.list({
      active: true,
      limit: 100,
    })) {
      if (config.metadata?.app === "DraftIQu") portalConfigs.push(config);
    }
    assert(portalConfigs.length === 1,
      "Expected exactly one active test portal configuration tagged for DraftIQu");
    assert(!portalConfigs[0].livemode, "DraftIQu portal configuration is live-mode");
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: customer.id,
      configuration: portalConfigs[0].id,
      return_url: "https://example.invalid/account",
    });
    assert(portalSession.configuration === portalConfigs[0].id,
      "Portal session did not use the tagged DraftIQu configuration");
    status("PASS: real test portal session used the discovered DraftIQu configuration");

    const entitlementsModuleUrl = new URL(
      `${API_SOURCE}/lib/entitlements.ts`,
      import.meta.url,
    ).href;
    let getEntitlements: GetEntitlements | null = null;

    for (const interval of ["monthly", "annual"] as const) {
      const subscription = await stripe.subscriptions.create({
        customer: customer.id,
        items: [{ price: prices[interval].priceId }],
        metadata: { clerkUserId },
        payment_behavior: "error_if_incomplete",
      });
      subscriptionIds.add(subscription.id);
      assert(!subscription.livemode, `Created ${interval} subscription is live-mode`);
      assert(subscription.status === "active", `${interval} subscription was not activated`);

      // Do not call getEntitlements yet: this proves the automatic webhook both
      // mirrored Stripe and reconciled the public.users cache without assistance.
      const active = await waitFor(`automatic ${interval} active mirror and cache`, async () => {
        const row = await cachedState(pool, subscription.id);
        return row?.mirror_status === "active" &&
          row.stripe_customer_id === customer.id &&
          row.stripe_subscription_id === subscription.id &&
          row.subscription_status === "active" &&
          row.plan === "premium" &&
          row.current_period_end != null &&
          row.cancel_at_period_end === false
          ? row : null;
      });
      assert(active.mirror_cancel_at_period_end === false,
        `${interval} mirror has an unexpected cancellation flag`);

      // Only now load/call the application's entitlement source of truth.
      if (!getEntitlements) {
        const entitlements = await import(entitlementsModuleUrl) as {
          getEntitlements: GetEntitlements;
        };
        getEntitlements = entitlements.getEntitlements;
      }
      const readEntitlements = getEntitlements;
      assert(readEntitlements, "Entitlements module did not export getEntitlements");
      const activeEntitlements = await readEntitlements(clerkUserId);
      assert(activeEntitlements.plan === "premium" && activeEntitlements.isPremium,
        `${interval} active subscription did not grant Premium`);
      assert(activeEntitlements.subscriptionStatus === "active",
        `${interval} active entitlement status is wrong`);
      assert(activeEntitlements.subscriptionInterval === interval,
        `${interval} entitlement interval is wrong`);
      assert(activeEntitlements.currentPeriodEnd != null &&
        Number.isFinite(Date.parse(activeEntitlements.currentPeriodEnd)),
      `${interval} entitlement period end is missing or invalid`);
      const stripePeriodEnd = subscription.items.data[0]?.current_period_end;
      assert(typeof stripePeriodEnd === "number",
        `${interval} Stripe subscription item has no period end`);
      assert(activeEntitlements.currentPeriodEnd === new Date(stripePeriodEnd * 1_000).toISOString(),
        `${interval} entitlement period end does not match Stripe`);
      status(`PASS: ${interval} automatic webhook mirror/cache and Premium entitlement`);

      await stripe.subscriptions.update(subscription.id, { cancel_at_period_end: true });
      await waitFor(`${interval} period-end cancellation`, async () => {
        const row = await cachedState(pool, subscription.id);
        return row?.mirror_status === "active" &&
          row.mirror_cancel_at_period_end === true &&
          row.subscription_status === "active" &&
          row.cancel_at_period_end === true &&
          row.plan === "premium" ? row : null;
      });
      const ending = await readEntitlements(clerkUserId);
      assert(ending.isPremium && ending.plan === "premium" && ending.cancelAtPeriodEnd,
        `${interval} period-end cancellation did not retain Premium`);
      status(`PASS: ${interval} period-end cancellation retains Premium`);

      await stripe.subscriptions.update(subscription.id, { cancel_at_period_end: false });
      await waitFor(`${interval} cancellation reversal`, async () => {
        const row = await cachedState(pool, subscription.id);
        return row?.mirror_status === "active" &&
          row.mirror_cancel_at_period_end === false &&
          row.subscription_status === "active" &&
          row.cancel_at_period_end === false &&
          row.plan === "premium" ? row : null;
      });
      const renewed = await readEntitlements(clerkUserId);
      assert(renewed.isPremium && !renewed.cancelAtPeriodEnd,
        `${interval} cancellation reversal did not restore renewal`);
      status(`PASS: ${interval} cancellation reversal restores renewal`);

      await stripe.subscriptions.cancel(subscription.id);
      await waitFor(`${interval} immediate cancellation`, async () => {
        const row = await cachedState(pool, subscription.id);
        return row?.mirror_status === "canceled" &&
          row.subscription_status === "canceled" &&
          row.plan === "free" ? row : null;
      });
      const canceled = await readEntitlements(clerkUserId);
      assert(!canceled.isPremium && canceled.plan === "free" &&
        canceled.subscriptionStatus === "canceled",
      `${interval} immediate cancellation did not remove Premium`);
      status(`PASS: ${interval} immediate cancellation removes Premium`);
    }

    status("SKIP: test-clock renewal is not exercised; renewal transitions remain unit-tested");
    status("PASS: real Stripe events, automatic webhook mirror, user cache, and entitlements verified");
  } finally {
    status("Cleanup: removing only this run's synthetic test data");
    const cleanupErrors: string[] = [];
    for (const subscriptionId of subscriptionIds) {
      try {
        const subscription = await stripe.subscriptions.retrieve(subscriptionId);
        assert(!subscription.livemode, "Cleanup refused a live-mode subscription");
        const customerId = typeof subscription.customer === "string"
          ? subscription.customer : subscription.customer.id;
        assert(customerIds.has(customerId), "Cleanup refused a subscription not owned by this run");
        if (!isTerminal(subscription.status)) await stripe.subscriptions.cancel(subscription.id);
      } catch (error) {
        if ((error as { code?: string }).code !== "resource_missing") {
          cleanupErrors.push(error instanceof Error ? error.message : "subscription cleanup failed");
        }
      }
    }
    for (const customerId of customerIds) {
      try {
        const owned = await stripe.customers.retrieve(customerId);
        assert(!owned.deleted && !owned.livemode, "Cleanup refused a live/deleted customer");
        assert(owned.metadata.clerkUserId === clerkUserId,
          "Cleanup refused a customer not owned by this run");
        await stripe.customers.del(customerId);
      } catch (error) {
        if ((error as { code?: string }).code !== "resource_missing") {
          cleanupErrors.push(error instanceof Error ? error.message : "customer cleanup failed");
        }
      }
    }
    try {
      await pool.query("DELETE FROM public.users WHERE clerk_user_id = $1", [clerkUserId]);
      await pool.query("DELETE FROM public.analytics_events WHERE clerk_user_id = $1", [clerkUserId]);
    } catch (error) {
      cleanupErrors.push(error instanceof Error ? error.message : "database cleanup failed");
    } finally {
      await pool.end();
    }
    if (cleanupErrors.length) {
      throw new Error(`Cleanup incomplete (${cleanupErrors.length} safe operation(s) failed)`);
    }
    status("Cleanup complete");
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown verification failure";
  console.error(`[premium-lifecycle] FAIL: ${message}`);
  process.exitCode = 1;
});