import { strict as assert } from "node:assert";
import { test } from "node:test";
import Stripe from "stripe";
import { WebhookHandlers } from "../src/webhookHandlers.ts";

// Local fixture signing secret and SDK only; no network or production Stripe.
const stripe = new Stripe("sk_test_local_fixture_only");
const secret = "whsec_local_fixture_only";
function signed(type: string, object: any = { customer: "cus_own", metadata: { clerkUserId: "own" } }) {
  const payload = JSON.stringify({ id: "evt_fixture", type, data: { object } });
  return { payload: Buffer.from(payload),
    signature: stripe.webhooks.generateTestHeaderString({ payload, secret }) };
}
function fixture() {
  const mutations: string[] = [];
  const reconciled: any[] = [];
  let failSync = false;
  let failReconcile = false;
  const dependencies: any = {
    getStripeSync: async () => ({ async processWebhook(payload: Buffer, signature: string) {
      // Mirrors the existing stripe-replit-sync trust boundary: signature first.
      const event = await stripe.webhooks.constructEventAsync(payload, signature, secret);
      if (failSync) throw new Error("sync failed");
      mutations.push(event.type);
    } }),
    reconcileCustomer: async (customer: string, hint: string) => {
      if (failReconcile) throw new Error("reconciliation failed");
      reconciled.push({ customer, hint });
    },
  };
  return { mutations, reconciled, dependencies,
    failSync() { failSync = true; }, failReconcile() { failReconcile = true; } };
}

test("missing, forged and tampered signatures never mutate or reconcile entitlements", async () => {
  const f = fixture();
  const event = signed("customer.subscription.updated");
  await assert.rejects(WebhookHandlers.processWebhook(event.payload, "", f.dependencies));
  await assert.rejects(WebhookHandlers.processWebhook(event.payload, "forged", f.dependencies));
  await assert.rejects(WebhookHandlers.processWebhook(
    Buffer.from(event.payload.toString().replace("cus_own", "cus_victim")), event.signature, f.dependencies));
  await assert.rejects(WebhookHandlers.processWebhook({} as Buffer, event.signature, f.dependencies));
  assert.deepEqual(f.mutations, []);
  assert.deepEqual(f.reconciled, []);
});

test("verified lifecycle events reconcile only after successful sync", async () => {
  for (const type of [
    "checkout.session.completed", "checkout.session.expired",
    "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed",
    "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
    "customer.subscription.paused", "customer.subscription.resumed",
    "invoice.paid", "invoice.payment_succeeded", "invoice.payment_failed",
  ]) {
    const f = fixture();
    const event = signed(type);
    await WebhookHandlers.processWebhook(event.payload, event.signature, f.dependencies);
    assert.deepEqual(f.mutations, [type]);
    assert.deepEqual(f.reconciled, [{ customer: "cus_own", hint: "own" }]);
  }
});

test("sync failures propagate for Stripe retry, reconciliation failure never invents a downgrade", async () => {
  const event = signed("customer.subscription.updated");
  const f = fixture();
  f.failSync();
  await assert.rejects(WebhookHandlers.processWebhook(event.payload, event.signature, f.dependencies), /sync failed/);
  assert.deepEqual(f.reconciled, []);
  const g = fixture();
  g.failReconcile();
  await WebhookHandlers.processWebhook(event.payload, event.signature, g.dependencies);
  assert.deepEqual(g.mutations, ["customer.subscription.updated"]);
  assert.deepEqual(g.reconciled, []);
});

test("modern invoice metadata, expanded customers, and unrelated events are handled safely", async () => {
  const f = fixture();
  const event = signed("invoice.paid", {
    customer: { id: "cus_own" }, parent: { subscription_details: { metadata: { clerkUserId: "own" } } },
  });
  await WebhookHandlers.processWebhook(event.payload, event.signature, f.dependencies);
  assert.deepEqual(f.reconciled, [{ customer: "cus_own", hint: "own" }]);
  const unrelated = signed("product.updated", { id: "prod_fixture" });
  await WebhookHandlers.processWebhook(unrelated.payload, unrelated.signature, f.dependencies);
  assert.equal(f.reconciled.length, 1);
});