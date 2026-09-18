import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import express from "express";
import { createBillingRouter } from "../src/routes/billing.ts";
import { billingReturnUrl, selectPremiumPrices, validateLivePrice, withBillingLock } from "../src/lib/billing.ts";

function catalog() {
  return [
    { product_id: "prod_premium", product_name: "DraftIQu Premium", id: "price_monthly", unit_amount: 1200, currency: "usd",
      billing_scheme: "per_unit", recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } },
    { product_id: "prod_premium", product_name: "DraftIQu Premium", id: "price_annual", unit_amount: 6000, currency: "usd",
      billing_scheme: "per_unit", recurring: { interval: "year", interval_count: 1, usage_type: "licensed" } },
  ];
}

/** Catalog shape confirmed by the read-only production audit; never calls Stripe. */
function legacyCatalog() {
  return [
    { ...catalog()[0], product_id: "prod_V0l5R1IcigjUor",
      product_name: "DraftIQu Premium Monthly", id: "price_1U0jZjAdyF6X6VVgzeJMqXL0" },
    { ...catalog()[1], product_id: "prod_V0l7iw8NPR8PUZ",
      product_name: "DraftIQu Premium Annual", id: "price_1U0jbjAdyF6X6VVgERAttnFh",
      recurring: { interval: "month", interval_count: 12, usage_type: "licensed" } },
  ];
}

/** Simulates independent checked-out DB connections sharing advisory locks. */
function database() {
  const tails = new Map<string, Promise<void>>();
  const rows = catalog();
  const queries: string[] = [];
  let inUse = 0;
  const capacity = { max: Infinity };
  return {
    rows, queries, capacity,
    async query(sql: string) {
      assert.ok(inUse < capacity.max, "nested pool acquisition would wait forever under saturation");
      queries.push(sql);
      return { rows };
    },
    async connect() {
      inUse++;
      let unlock: (() => void) | undefined;
      return {
        async query(sql: string, values?: string[]) {
          queries.push(sql);
          if (sql.includes("pg_advisory_xact_lock")) {
            const key = values![0];
            const previous = tails.get(key) ?? Promise.resolve();
            const next = new Promise<void>((resolve) => { unlock = resolve; });
            tails.set(key, previous.then(() => next));
            await previous;
          }
          if (sql === "COMMIT" || sql === "ROLLBACK") { unlock?.(); unlock = undefined; }
          if (sql.includes("SELECT p.id AS product_id")) return { rows };
          return { rows: [] };
        },
        release() {
          assert.equal(unlock, undefined, "transaction must release the advisory lock");
          inUse--;
        },
      };
    },
  };
}

async function fixture(t: TestContext) {
  const pool = database();
  const users = new Map<string, any>([["free", { stripe_customer_id: "cus_free" }]]);
  const subscriptions: any[] = [];
  const sessions: any[] = [];
  const created: any[] = [];
  const customers: any[] = [];
  const portal: any[] = [];
  const invoiceCustomers: string[] = [];
  const ensured: string[] = [];
  const portalConfigs: any[] = [{ id: "bpc_app", active: true, metadata: { app: "DraftIQu" } }];
  let livePriceActive = true;
  let createFailure = false;
  const stripe: any = {
    prices: { async retrieve(id: string) {
      const row = pool.rows.find((p) => p.id === id)!;
      return { ...row, active: livePriceActive,
         product: { id: row.product_id, name: row.product_name, active: true } };
    } },
    customers: { async create(params: any, options: any) {
      customers.push({ params, options }); return { id: `cus_${params.metadata.clerkUserId}` };
    } },
    subscriptions: { async *list({ customer }: any) {
      yield* subscriptions.filter((s) => s.customer === customer);
    } },
    checkout: { sessions: {
      async *list({ customer }: any) { yield* sessions.filter((s) => s.customer === customer); },
      async listLineItems(id: string) {
        return { data: [{ price: { id: sessions.find((s) => s.id === id).priceId }, quantity: 1 }], has_more: false };
      },
      async expire(id: string) {
        const session = sessions.find((s) => s.id === id);
        if (session.status !== "open") throw new Error("Session is no longer open");
        session.status = "expired";
        return session;
      },
      async create(params: any, options: any) {
        created.push({ params, options });
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (createFailure) throw new Error("Stripe temporarily unavailable");
        const id = `cs_${created.length}`;
        const session = { id, url: `https://checkout.stripe.test/${id}`, status: "open",
          mode: "subscription", customer: params.customer, priceId: params.line_items[0].price, created: created.length };
        sessions.unshift(session);
        return session;
      },
    } },
    billingPortal: {
      configurations: { async *list() { yield* portalConfigs; } },
      sessions: { async create(params: any) { portal.push(params); return { url: "https://billing.stripe.test/own" }; } },
    },
    invoices: { async list({ customer }: any) {
      invoiceCustomers.push(customer);
      return { data: [{ id: `in_${customer}`, amount_paid: 1200, created: 1789705200 }] };
    } },
  };
  const deps: any = {
    pool, getStripe: async () => stripe, getOrigin: () => "https://draftiqu.test",
    ensureUser: async (id: string) => { ensured.push(id); },
    getEntitlements: async (id: string) => ({ isFounder: id === "founder", isPremium: ["founder", "premium", "comp"].includes(id) }),
    getUserRow: async (id: string) => users.get(id) ?? null,
    setStripeCustomerId: async (id: string, customer: string) => users.set(id, { stripe_customer_id: customer }),
    recordAnalyticsEvent: async () => {},
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const id = req.headers["x-test-user"] as string | undefined;
    Object.defineProperty(req, "auth", { value: () => ({
      userId: id, sessionClaims: id ? { userId: id, sub: id } : null,
      tokenType: "session_token", isAuthenticated: !!id,
    }) });
    next();
  });
  // Separate router instances share only the database/provider, like workers.
  app.use("/a", createBillingRouter(deps));
  app.use("/b", createBillingRouter(deps));
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address() as { port: number };
  async function request(path: string, body?: any, user: string | null = "free", worker = "a") {
    const response = await fetch(`http://127.0.0.1:${address.port}/${worker}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  return { request, pool, stripe, users, subscriptions, sessions, created, customers, portal,
    invoiceCustomers, ensured, portalConfigs,
    disableLivePrice() { livePriceActive = false; },
    failCreate(value: boolean) { createFailure = value; } };
}

test("config and checkout lock both exact prices, including 12-month annual equivalent", async (t) => {
  const f = await fixture(t);
  const config = await f.request("/config");
  assert.deepEqual(config.body, {
    product: "DraftIQu Premium",
    monthly: { priceId: "price_monthly", amount: 1200, currency: "usd" },
    annual: { priceId: "price_annual", amount: 6000, currency: "usd" },
  });
  for (const interval of ["monthly", "annual"]) {
    const response = await f.request("/checkout", { priceId: `price_${interval}`, interval }, interval);
    assert.equal(response.status, 200);
    assert.equal(f.created.at(-1).params.line_items[0].price, `price_${interval}`);
    assert.equal(f.created.at(-1).params.subscription_data.trial_period_days, undefined);
    assert.equal(f.created.at(-1).params.allow_promotion_codes, undefined);
  }
  const rows = catalog();
  rows[1].recurring = { interval: "month", interval_count: 12, usage_type: "licensed" };
  assert.equal(selectPremiumPrices(rows).annual.amount, 6000);
});

test("legacy live catalog resolves separate approved products without exposing internal product IDs", async (t) => {
  const f = await fixture(t);
  const rows = legacyCatalog();
  f.pool.rows.splice(0, f.pool.rows.length, ...rows);
  const selected = selectPremiumPrices(rows);
  assert.equal(selected.productId, null);
  assert.equal(selected.monthly.productId, rows[0].product_id);
  assert.equal(selected.annual.productId, rows[1].product_id);
  const config = await f.request("/config");
  assert.equal(config.status, 200);
  assert.deepEqual(config.body, {
    product: "DraftIQu Premium",
    monthly: { priceId: rows[0].id, amount: 1200, currency: "usd" },
    annual: { priceId: rows[1].id, amount: 6000, currency: "usd" },
  });
  for (const [index, interval] of ["monthly", "annual"].entries()) {
    const response = await f.request("/checkout", {
      interval, priceId: rows[index].id, productId: "prod_client_spoof",
    }, interval);
    assert.equal(response.status, 200);
    assert.equal(f.created.at(-1).params.line_items[0].price, rows[index].id);
    assert.equal(f.created.at(-1).params.subscription_data.trial_period_days, undefined);
  }
});

test("legacy catalog fails closed for arbitrary names, wrong plan names and duplicate products or prices", () => {
  const rows = legacyCatalog();
  for (const invalid of [
    rows.map((r) => ({ ...r, product_name: "Unapproved Premium" })),
    rows.map((r, index) => ({ ...r, product_name: rows[1 - index].product_name })),
    [...rows, { ...rows[0], product_id: "prod_duplicate", id: null }],
    [...rows, { ...rows[1], product_id: "prod_duplicate", unit_amount: 1 }],
    [...rows, { ...rows[0], id: "price_duplicate" }],
    [...rows, ...catalog()],
  ]) assert.throws(() => selectPremiumPrices(invalid), /unavailable or ambiguous/);
  assert.equal(selectPremiumPrices(catalog()).productId, "prod_premium");
});

test("live price validation binds approved interval names to the selected expanded product and locked terms", async () => {
  for (const [index, interval] of (["monthly", "annual"] as const).entries()) {
    for (const rows of [catalog(), legacyCatalog()]) {
      const row = rows[index];
      const valid: any = {
        ...row, active: true,
        product: { id: row.product_id, name: row.product_name, active: true },
      };
      let response = valid;
      const stripe: any = {
        prices: { async retrieve(id: string, options: any) {
          assert.equal(id, row.id);
          assert.deepEqual(options, { expand: ["product"] });
          return response;
        } },
      };
      await validateLivePrice(stripe, row.id, row.product_id, interval);
      for (const changed of [
        { active: false },
        { product: row.product_id },
        { product: { ...valid.product, deleted: true } },
        { product: { ...valid.product, active: false } },
        { product: { ...valid.product, id: "prod_wrong_identity" } },
        { product: { ...valid.product, name: "Unapproved Premium" } },
        { product: { ...valid.product, name: interval === "monthly" ? "DraftIQu Premium Annual" : "DraftIQu Premium Monthly" } },
        { currency: "eur" }, { unit_amount: 1 }, { billing_scheme: "tiered" },
        { recurring: { ...row.recurring, usage_type: "metered" } },
        { recurring: { interval: "month", interval_count: 2, usage_type: "licensed" } },
      ]) {
        response = { ...valid, ...changed };
        await assert.rejects(
          validateLivePrice(stripe, row.id, row.product_id, interval),
          /selected Premium price is no longer available/,
        );
      }
    }
  }
});

test("invalid, spoofed, mismatched, stale, missing and ambiguous prices cannot checkout", async (t) => {
  const f = await fixture(t);
  for (const body of [
    { priceId: "price_other", premium: true, amount: 1 },
    { priceId: "price_monthly", interval: "annual" },
    { interval: "week" }, { priceId: 123 }, { premium: true },
  ]) assert.equal((await f.request("/checkout", body)).status, 400);
  f.disableLivePrice();
  assert.equal((await f.request("/checkout", { interval: "monthly" })).status, 503);
  assert.equal(f.created.length, 0);
  for (const rows of [
    [], catalog().slice(0, 1), [...catalog(), catalog()[0]],
    [...catalog(), { ...catalog()[0], product_id: "other" }],
    catalog().map((r) => ({ ...r, currency: "eur" })),
    catalog().map((r) => ({ ...r, unit_amount: 100 })),
    catalog().map((r) => ({ ...r, recurring: { ...r.recurring, usage_type: "metered" } })),
  ]) assert.throws(() => selectPremiumPrices(rows), /unavailable or ambiguous/);
});

test("authentication, Founder, paid and comp safeguards precede any Stripe creation", async (t) => {
  const f = await fixture(t);
  assert.equal((await f.request("/checkout", { interval: "monthly" }, null)).status, 401);
  assert.equal((await f.request("/checkout", { interval: "monthly" }, "founder")).status, 403);
  for (const user of ["premium", "comp"]) {
    assert.equal((await f.request("/checkout", { interval: "monthly" }, user)).status, 409);
  }
  assert.equal(f.created.length, 0);
  assert.equal(f.customers.length, 0);
});

test("separate workers serialize concurrent checkout/customer creation and reuse an open session", async (t) => {
  const f = await fixture(t);
  const responses = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    f.request("/checkout", { interval: "monthly" }, "new", i % 2 ? "a" : "b")));
  assert.ok(responses.every((r) => r.status === 200));
  assert.equal(new Set(responses.map((r) => r.body.url)).size, 1);
  assert.equal(f.created.length, 1);
  assert.equal(f.customers.length, 1);
  assert.equal(f.pool.queries.filter((q) => q.includes("pg_advisory_xact_lock")).length, 8);
});

test("checkout reads catalog on its lock connection even when the billing pool is saturated", async (t) => {
  const f = await fixture(t);
  // A one-slot pool deterministically saturates as soon as the advisory-lock
  // connection is checked out. Any nested pool.query would deadlock in pg.
  f.pool.capacity.max = 1;
  const response = await f.request("/checkout", { interval: "monthly" });
  assert.equal(response.status, 200);
  assert.equal(f.created.length, 1);
  assert.ok(f.pool.queries.some((query) => query.includes("SELECT p.id AS product_id")));
});

test("switching intervals expires the old open checkout, retries keep a stable idempotency key", async (t) => {
  const f = await fixture(t);
  await f.request("/checkout", { interval: "monthly" });
  await f.request("/checkout", { interval: "annual" });
  assert.equal(f.sessions.find((s) => s.priceId === "price_monthly").status, "expired");
  assert.equal(f.sessions.filter((s) => s.status === "open").length, 1);
  assert.notEqual(f.created[0].options.idempotencyKey, f.created[1].options.idempotencyKey);
  f.failCreate(true);
  assert.equal((await f.request("/checkout", { interval: "monthly" }, "retry")).status, 503);
  assert.equal((await f.request("/checkout", { interval: "monthly", returnPath: "/premium" }, "retry")).status, 503);
  assert.equal(f.created.at(-1).options.idempotencyKey, f.created.at(-2).options.idempotencyKey);
  f.failCreate(false);
  assert.equal((await f.request("/checkout", { interval: "monthly" }, "retry")).status, 200);
});

test("live active, failed, paused and pending Stripe subscriptions block duplicates before webhook arrival", async (t) => {
  const f = await fixture(t);
  for (const status of ["active", "trialing", "past_due", "unpaid", "incomplete", "paused"]) {
    f.subscriptions.splice(0, Infinity, { id: "sub_existing", customer: "cus_free", status });
    assert.equal((await f.request("/checkout", { interval: "monthly" })).status, 409, status);
  }
  f.subscriptions.length = 0;
  f.sessions.push({ id: "cs_pending", customer: "cus_free", mode: "subscription", status: "complete", subscription: "sub_pending" });
  assert.equal((await f.request("/checkout", { interval: "monthly" })).status, 409);
  assert.equal(f.created.length, 0);
  f.subscriptions.push({ id: "sub_pending", customer: "cus_free", status: "canceled" });
  assert.equal((await f.request("/checkout", { interval: "monthly" })).status, 200);
});

test("a checkout completion racing expiration or the final subscription check fails closed", async (t) => {
  const f = await fixture(t);
  await f.request("/checkout", { interval: "monthly" });
  f.stripe.checkout.sessions.expire = async () => { throw new Error("Checkout already completed"); };
  assert.equal((await f.request("/checkout", { interval: "annual" })).status, 503);
  assert.equal(f.created.length, 1);
  f.sessions.length = 0;
  let reads = 0;
  f.stripe.subscriptions.list = async function* () {
    if (++reads === 2) yield { id: "sub_just_created", status: "active" };
  };
  assert.equal((await f.request("/checkout", { interval: "annual" })).status, 409);
  assert.equal(f.created.length, 1);
});

test("checkout and portal ignore client identity; invoices only load the signed-in customer's history", async (t) => {
  const f = await fixture(t);
  const spoof = { interval: "monthly", userId: "victim", customer: "cus_victim",
    stripeCustomerId: "cus_victim", premium: true, returnPath: "//evil.test/account" };
  assert.equal((await f.request("/checkout", spoof)).status, 200);
  assert.equal(f.created[0].params.customer, "cus_free");
  assert.deepEqual(f.created[0].params.metadata, { clerkUserId: "free" });
  assert.equal(f.created[0].params.success_url, "https://draftiqu.test/account?billing=success");
  assert.equal((await f.request("/portal", spoof)).status, 200);
  assert.equal(f.portal[0].customer, "cus_free");
  assert.equal(f.portal[0].configuration, "bpc_app");
  assert.equal(f.portal[0].return_url, "https://draftiqu.test/account");
  const invoices = await f.request("/invoices?customer=cus_victim&userId=victim");
  assert.equal(invoices.body.invoices[0].id, "in_cus_free");
  assert.deepEqual(f.invoiceCustomers, ["cus_free"]);
  assert.deepEqual(f.ensured, ["free"]);
  assert.equal((await f.request("/portal", spoof, "no-account")).status, 400);
  assert.equal((await f.request("/invoices", undefined, null)).status, 401);
  assert.equal((await f.request("/portal", {}, null)).status, 401);
});

test("portal config is explicit, supports default, and fails actionably when absent or ambiguous", async (t) => {
  const f = await fixture(t);
  f.portalConfigs.length = 0;
  let response = await f.request("/portal", {});
  assert.equal(response.status, 503);
  assert.match(response.body.error, /Contact support/);
  f.portalConfigs.push({ id: "bpc_default", is_default: true, metadata: {} });
  assert.equal((await f.request("/portal", {})).status, 200);
  assert.equal(f.portal[0].configuration, "bpc_default");
  f.portalConfigs.push(...["a", "b"].map((id) => ({ id, metadata: { app: "DraftIQu" } })));
  assert.equal((await f.request("/portal", {})).status, 503);
});

test("safe return URLs preserve queries and never allow external origins", () => {
  for (const path of ["//evil.test", "/\\evil.test", "https://evil.test", "/%2fevil.test", "/\nevil.test"]) {
    assert.equal(new URL(billingReturnUrl("https://draftiqu.test", path)).origin, "https://draftiqu.test");
  }
  assert.equal(billingReturnUrl("https://draftiqu.test", "/premium?interval=annual#plans", "success"),
    "https://draftiqu.test/premium?interval=annual&billing=success#plans");
});

test("advisory lock rolls back and releases even on failure", async () => {
  const pool = database();
  await assert.rejects(withBillingLock(pool as any, "free", async () => { throw new Error("failure"); }));
  assert.equal(await withBillingLock(pool as any, "free", async () => "recovered"), "recovered");
  assert.ok(pool.queries.includes("ROLLBACK"));
});