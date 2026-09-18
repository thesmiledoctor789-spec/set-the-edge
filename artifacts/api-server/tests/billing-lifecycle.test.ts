import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  getEntitlements, reconcileCustomer, stripeDate, subscriptionMetadata,
} from "../src/lib/entitlements.ts";

function fixture() {
  const user: any = {
    is_founder: false, comp_premium: false, stripe_customer_id: "cus_own",
    stripe_subscription_id: null, subscription_status: null,
    current_period_end: null, cancel_at_period_end: false,
  };
  let subscription: any = null;
  let failSync = false;
  const updates: any[] = [];
  const analytics: string[] = [];
  const database: any = { async query(sql: string, values: any[]) {
    if (sql.includes("FROM users")) return { rows: [{ ...user }] };
    if (sql.includes("FROM stripe.subscriptions")) {
      if (failSync) throw new Error("Stripe mirror unavailable");
      return { rows: subscription ? [{ ...subscription }] : [] };
    }
    if (sql.includes("UPDATE users")) {
      updates.push(values);
      Object.assign(user, { stripe_subscription_id: values[1], subscription_status: values[2],
        current_period_end: values[3], cancel_at_period_end: values[4], plan: values[5] });
      return { rows: [] };
    }
    throw new Error(`Unexpected test query: ${sql}`);
  } };
  return {
    user, updates, analytics,
    setSubscription(status: string, interval = "month", periodEnd = 1800000000, cancel = false) {
      subscription = { id: "sub_own", status, cancel_at_period_end: cancel,
        items: { data: [{ price: { recurring: { interval, interval_count: 1 } },
          current_period_end: periodEnd }] } };
    },
    missing() { subscription = null; },
    fail() { failSync = true; },
    load: () => getEntitlements("own", database, async (event) => { analytics.push(event); }),
  };
}

test("monthly/annual subscription activation, period-end cancellation, renewal and expiration", async () => {
  for (const [interval, expected] of [["month", "monthly"], ["year", "annual"]]) {
    const f = fixture();
    assert.equal((await f.load()).plan, "free");
    f.setSubscription("active", interval);
    const active = await f.load();
    assert.equal(active.isPremium, true);
    assert.equal(active.subscriptionInterval, expected);
    assert.equal(active.currentPeriodEnd, stripeDate(1800000000));
    f.setSubscription("active", interval, 1803000000);
    await f.load();
    assert.equal(f.user.current_period_end, stripeDate(1803000000), "renewal updates even if status unchanged");
    f.setSubscription("active", interval, 1803000000, true);
    const cancel = await f.load();
    assert.equal(cancel.cancelAtPeriodEnd, true);
    assert.equal(cancel.isPremium, true);
    f.setSubscription("canceled", interval, 1803000000);
    assert.equal((await f.load()).isPremium, false);
    assert.equal(f.user.plan, "free");
    assert.ok(f.analytics.includes("subscription_started"));
    assert.ok(f.analytics.includes("subscription_cancelled"));
  }
});

test("past_due keeps the existing grace policy; restoration and terminal states are authoritative", async () => {
  const f = fixture();
  for (const status of ["trialing", "active", "past_due"]) {
    f.setSubscription(status);
    assert.equal((await f.load()).isPremium, true, status);
  }
  f.setSubscription("active");
  assert.equal((await f.load()).isPremium, true);
  assert.ok(f.analytics.includes("subscription_renewed"));
  for (const status of ["canceled", "unpaid", "incomplete", "incomplete_expired", "paused"]) {
    f.setSubscription(status);
    assert.equal((await f.load()).isPremium, false, status);
  }
});

test("Founder and admin-comp overrides preserve access regardless of Stripe failure/expiration", async () => {
  for (const field of ["is_founder", "comp_premium"]) {
    const f = fixture();
    f.user[field] = true;
    f.user.founder_granted_at = "2026-01-01T00:00:00.000Z";
    f.fail();
    const entitlement = await f.load();
    assert.equal(entitlement.isPremium, true);
    assert.equal(entitlement.plan, field === "is_founder" ? "founder" : "premium");
    assert.equal(entitlement.subscriptionInterval, null);
    assert.equal(f.updates.length, 0);
  }
});

test("mirror lag cannot erase a trusted entitlement, while query failure surfaces without cache mutation", async () => {
  const f = fixture();
  f.setSubscription("active");
  await f.load();
  const previous = { ...f.user };
  f.missing();
  assert.equal((await f.load()).isPremium, true);
  assert.deepEqual(f.user, previous);
  assert.equal(f.updates.length, 1);
  f.fail();
  await assert.rejects(f.load(), /mirror unavailable/);
  assert.deepEqual(f.user, previous);
  assert.equal(f.updates.length, 1);
});

test("retained access during mirror lag ends when an explicit terminal update arrives", async () => {
  for (const terminal of ["canceled", "incomplete_expired", "unpaid", "paused"]) {
    const f = fixture();
    f.setSubscription("active");
    await f.load();
    f.missing();
    assert.equal((await f.load()).isPremium, true);
    f.setSubscription(terminal);
    const ended = await f.load();
    assert.equal(ended.isPremium, false, terminal);
    assert.equal(ended.subscriptionStatus, terminal);
    assert.equal(f.user.plan, "free");
    // A later gap must preserve the terminal snapshot, not restore old access.
    f.missing();
    assert.equal((await f.load()).isPremium, false, terminal);
  }
});

test("period metadata safely handles old/new Stripe layouts, ambiguous intervals, and bad timestamps", () => {
  assert.deepEqual(subscriptionMetadata({
    current_period_end: "1800000000", plan: { interval: "month", interval_count: 12 },
  }), { subscriptionInterval: "annual", currentPeriodEnd: stripeDate(1800000000) });
  assert.deepEqual(subscriptionMetadata({
    current_period_end: "invalid", items: { data: [
      { price: { recurring: { interval: "month" } }, current_period_end: 1803000000 },
      { price: { recurring: { interval: "year" } }, current_period_end: 1800000000 },
    ] },
  }), { subscriptionInterval: null, currentPeriodEnd: stripeDate(1800000000) });
  assert.equal(stripeDate("not-a-date"), null);
  assert.equal(stripeDate(Infinity), null);
  assert.equal(stripeDate(null), null);
  assert.equal(stripeDate("2027-01-15T08:00:00Z"), "2027-01-15T08:00:00.000Z");
});

test("reconciliation prefers stored customer ownership and cannot overwrite another mapping using metadata", async () => {
  const refreshed: string[] = [];
  const queries: string[] = [];
  await reconcileCustomer("cus_owner", "spoofed-hint", {
    database: { async query(sql: string) {
      queries.push(sql); return { rows: [{ clerk_user_id: "owner" }] };
    } } as any,
    getEntitlements: async (id: string) => { refreshed.push(id); return {} as any; },
  });
  assert.deepEqual(refreshed, ["owner"]);
  assert.equal(queries.length, 1);
  await reconcileCustomer("cus_unmapped", "already-linked-user", {
    database: { async query(sql: string) {
      if (sql.includes("UPDATE")) assert.match(sql, /AND stripe_customer_id IS NULL/);
      return { rows: [] };
    } } as any,
    getEntitlements: async () => { assert.fail("must not refresh a different user's account"); },
  });
});