import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type Stripe from "stripe";

export const PREMIUM_PRODUCT_NAME = "DraftIQu Premium";
export type SubscriptionInterval = "monthly" | "annual";

export class BillingError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function subscriptionInterval(recurring: {
  interval?: string;
  interval_count?: number | null;
} | null | undefined): SubscriptionInterval | null {
  const count = recurring?.interval_count ?? 1;
  if (recurring?.interval === "month" && count === 1) return "monthly";
  if ((recurring?.interval === "year" && count === 1) ||
      (recurring?.interval === "month" && count === 12)) return "annual";
  return null;
}

interface CatalogRow {
  product_id: string;
  id: string | null;
  unit_amount: number | string | null;
  currency: string | null;
  recurring: { interval?: string; interval_count?: number; usage_type?: string } | null;
  billing_scheme: string | null;
}

export function selectPremiumPrices(rows: CatalogRow[]) {
  if (new Set(rows.map((r) => r.product_id)).size !== 1) {
    throw new BillingError(503, "Premium product is unavailable or ambiguous.");
  }
  const select = (interval: SubscriptionInterval, amount: number) => {
    const matches = rows.filter((r) =>
      r.id && r.currency === "usd" && Number(r.unit_amount) === amount &&
      r.billing_scheme === "per_unit" && r.recurring?.usage_type === "licensed" &&
      subscriptionInterval(r.recurring) === interval);
    if (matches.length !== 1) {
      throw new BillingError(503, `Premium ${interval} price is unavailable or ambiguous.`);
    }
    return { priceId: matches[0].id!, amount, currency: "usd" };
  };
  return {
    productId: rows[0].product_id,
    product: PREMIUM_PRODUCT_NAME,
    monthly: select("monthly", 1200),
    annual: select("annual", 6000),
  };
}

export async function loadPremiumPrices(pool: Pick<Pool, "query">) {
  const { rows } = await pool.query(
    `SELECT p.id AS product_id, pr.id, pr.unit_amount, pr.currency, pr.recurring, pr.billing_scheme
     FROM stripe.products p
     LEFT JOIN stripe.prices pr ON pr.product = p.id AND pr.active = true
     WHERE p.name = $1 AND p.active = true`,
    [PREMIUM_PRODUCT_NAME],
  );
  return selectPremiumPrices(rows);
}

/**
 * A database lock (not an in-process mutex) serializes ALL checkout work for a
 * user across workers. Customer writes use their existing committed connection,
 * so an external Stripe success isn't undone by a later checkout failure.
 */
export async function withBillingLock<T>(
  pool: Pool,
  userId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`billing:${userId}`]);
    // Reuse this connection for reads from the billing pool. Acquiring a second
    // connection while every worker holds a lock connection can deadlock.
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { broken = true; }
    throw error;
  } finally {
    client.release(broken);
  }
}

export function billingIdempotencyKey(...parts: string[]) {
  return `draftiqu:${createHash("sha256").update(JSON.stringify(parts)).digest("hex")}`;
}

export function billingReturnUrl(origin: string, input: unknown, state?: string) {
  // Backslashes, control characters, protocol-relative and encoded paths can
  // be normalized into a foreign origin by browsers/proxies. Accept only a
  // normal site-relative path and verify the parsed origin as well.
  const path = typeof input === "string" && /^\/(?!\/)/.test(input) &&
    !/[\\\u0000-\u0020]/.test(input) && !/%(?:2f|5c|0[ad])/i.test(input)
    ? input : "/account";
  const url = new URL(path, origin);
  if (url.origin !== new URL(origin).origin) throw new BillingError(400, "Invalid return path.");
  if (state) url.searchParams.set("billing", state);
  return url.toString();
}

/** Check current Stripe state, not just the eventually consistent mirror. */
export async function prepareCheckout(stripe: Stripe, customer: string, priceId: string) {
  const terminalSubscriptions = new Set<string>();
  for await (const sub of stripe.subscriptions.list({ customer, status: "all", limit: 100 })) {
    if (!["canceled", "incomplete_expired"].includes(sub.status)) {
      throw new BillingError(409, "A subscription already exists or is pending. Manage it from Account.");
    }
    terminalSubscriptions.add(sub.id);
  }
  const sessions: Stripe.Checkout.Session[] = [];
  for await (const session of stripe.checkout.sessions.list({ customer, limit: 100 })) {
    if (session.mode === "subscription") sessions.push(session);
  }
  // A completed asynchronous checkout can precede subscription creation.
  if (sessions.some((s) => {
    const subId = typeof s.subscription === "string" ? s.subscription : s.subscription?.id;
    return s.status === "complete" && (!subId || !terminalSubscriptions.has(subId));
  })) {
    throw new BillingError(409, "Your subscription update is pending. Check Account before trying again.");
  }
  let reusable: Stripe.Checkout.Session | null = null;
  for (const session of sessions.filter((s) => s.status === "open")) {
    const items = await stripe.checkout.sessions.listLineItems(session.id, { limit: 100 });
    if (!reusable && session.url && items.data.length === 1 &&
        !items.has_more && items.data[0].price?.id === priceId && items.data[0].quantity === 1) {
      reusable = session;
    } else {
      // If it completed concurrently Stripe refuses expiration: fail closed.
      await stripe.checkout.sessions.expire(session.id);
    }
  }
  // Catch a payment completed while alternate sessions were being expired.
  for await (const sub of stripe.subscriptions.list({ customer, status: "all", limit: 100 })) {
    if (!["canceled", "incomplete_expired"].includes(sub.status)) {
      throw new BillingError(409, "A subscription already exists or is pending. Manage it from Account.");
    }
  }
  return {
    reusable,
    // Stable retry key until Stripe has observed a session; once expired,
    // its id advances the generation without time-bucket retry races.
    generation: sessions[0]?.id ?? "initial",
  };
}

export async function validateLivePrice(
  stripe: Stripe,
  priceId: string,
  productId: string,
  interval: SubscriptionInterval,
) {
  const price = await stripe.prices.retrieve(priceId, { expand: ["product"] });
  const product = price.product;
  if (!price.active || typeof product === "string" || product.deleted ||
      !product.active || product.id !== productId || product.name !== PREMIUM_PRODUCT_NAME ||
      price.currency !== "usd" || price.unit_amount !== (interval === "monthly" ? 1200 : 6000) ||
      price.billing_scheme !== "per_unit" || price.recurring?.usage_type !== "licensed" ||
      subscriptionInterval(price.recurring) !== interval) {
    throw new BillingError(503, "The selected Premium price is no longer available.");
  }
}