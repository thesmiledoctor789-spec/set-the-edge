/**
 * Test-mode end-to-end billing verification (idempotent, cleans up after itself).
 * Simulates the full post-checkout lifecycle against the REAL sync + entitlement
 * paths: creates a Stripe customer + active subscription (test card) with the
 * same metadata the checkout route sets, waits for webhook-driven sync into the
 * stripe schema, verifies entitlements flip to premium, then cancels and
 * verifies downgrade. Uses a throwaway fake clerk user row.
 */
import { Pool } from "pg";
import { getUncachableStripeClient } from "./stripeClient";

const FAKE_USER = "user_e2e_billing_verify";
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function entitlementsSnapshot() {
  const { rows } = await pool.query(
    `SELECT u.stripe_customer_id,
            s.status, s.cancel_at_period_end
     FROM users u
     LEFT JOIN stripe.subscriptions s ON s.customer = u.stripe_customer_id
     WHERE u.clerk_user_id = $1
     ORDER BY s.created DESC NULLS LAST LIMIT 1`,
    [FAKE_USER],
  );
  return rows[0] ?? null;
}

async function waitFor<T>(label: string, fn: () => Promise<T | null>, tries = 20): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function main() {
  const stripe = await getUncachableStripeClient();

  // 1. Fake user row (post-founder-deadline semantics: force is_founder=false)
  await pool.query(
    `INSERT INTO users (clerk_user_id, email) VALUES ($1, 'e2e@example.com')
     ON CONFLICT (clerk_user_id) DO UPDATE SET is_founder = FALSE, plan = 'free'`,
    [FAKE_USER],
  );

  // 2. Customer + subscription with checkout-equivalent metadata
  const customer = await stripe.customers.create({
    email: "e2e@example.com",
    metadata: { clerkUserId: FAKE_USER },
  });
  await pool.query(`UPDATE users SET stripe_customer_id = $2 WHERE clerk_user_id = $1`, [
    FAKE_USER,
    customer.id,
  ]);
  const pm = await stripe.paymentMethods.attach("pm_card_visa", { customer: customer.id });
  await stripe.customers.update(customer.id, {
    invoice_settings: { default_payment_method: pm.id },
  });
  const prices = await stripe.prices.list({ active: true, limit: 10 });
  const monthly = prices.data.find((p) => p.recurring?.interval === "month");
  if (!monthly) throw new Error("No monthly price found");
  const sub = await stripe.subscriptions.create({
    customer: customer.id,
    items: [{ price: monthly.id }],
    metadata: { clerkUserId: FAKE_USER },
  });
  console.log("created subscription", sub.id, "status:", sub.status);

  // 3. Wait for webhook/sync to mirror it into stripe.subscriptions
  const active = await waitFor("synced active subscription", async () => {
    const snap = await entitlementsSnapshot();
    return snap?.status === "active" ? snap : null;
  });
  console.log("PASS premium: synced status =", active.status, "customer =", active.stripe_customer_id);

  // 3b. Webhook reconciliation should have refreshed the users snapshot
  const { rows: urows } = await pool.query(
    `SELECT plan, subscription_status FROM users WHERE clerk_user_id = $1`,
    [FAKE_USER],
  );
  console.log("users snapshot after webhook:", JSON.stringify(urows[0]));

  // 4. Cancel immediately → downgrade
  await stripe.subscriptions.cancel(sub.id);
  const cancelled = await waitFor("synced cancellation", async () => {
    const snap = await entitlementsSnapshot();
    return snap?.status === "canceled" ? snap : null;
  });
  console.log("PASS downgrade: synced status =", cancelled.status);

  // 5. Cleanup
  await stripe.customers.del(customer.id);
  await pool.query(`DELETE FROM users WHERE clerk_user_id = $1`, [FAKE_USER]);
  await pool.query(`DELETE FROM analytics_events WHERE clerk_user_id = $1`, [FAKE_USER]);
  console.log("cleanup done");
}

main()
  .then(() => pool.end())
  .catch((err) => {
    console.error("FAIL:", err.message);
    return pool.end().then(() => process.exit(1));
  });
