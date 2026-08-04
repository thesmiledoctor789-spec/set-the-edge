import { getUncachableStripeClient } from "./stripeClient";

/**
 * Creates the DraftIQu Premium product with monthly ($12.99) and annual
 * ($69.99) prices in Stripe. Idempotent — safe to run multiple times.
 *
 * Run with: pnpm --filter @workspace/scripts exec tsx src/seed-products.ts
 */
const PRODUCT_NAME = "DraftIQu Premium";

async function main() {
  const stripe = await getUncachableStripeClient();

  let product;
  const existing = await stripe.products.search({
    query: `name:'${PRODUCT_NAME}' AND active:'true'`,
  });
  if (existing.data.length > 0) {
    product = existing.data[0];
    console.log(`Product already exists: ${product.id}`);
  } else {
    product = await stripe.products.create({
      name: PRODUCT_NAME,
      description:
        "Live league sync, projection editing, player compare, PDF exports, and every future premium tool.",
      metadata: { app: "draftiqu" },
    });
    console.log(`Created product: ${product.id}`);
  }

  const prices = await stripe.prices.list({ product: product.id, active: true, limit: 20 });
  const hasMonthly = prices.data.some(
    (p) => p.recurring?.interval === "month" && p.unit_amount === 1299,
  );
  const hasAnnual = prices.data.some(
    (p) => p.recurring?.interval === "year" && p.unit_amount === 6999,
  );

  if (!hasMonthly) {
    const m = await stripe.prices.create({
      product: product.id,
      unit_amount: 1299,
      currency: "usd",
      recurring: { interval: "month" },
      metadata: { plan_key: "premium_monthly" },
    });
    console.log(`Created monthly price $12.99: ${m.id}`);
  } else {
    console.log("Monthly price already exists");
  }

  if (!hasAnnual) {
    const y = await stripe.prices.create({
      product: product.id,
      unit_amount: 6999,
      currency: "usd",
      recurring: { interval: "year" },
      metadata: { plan_key: "premium_annual" },
    });
    console.log(`Created annual price $69.99: ${y.id}`);
  } else {
    console.log("Annual price already exists");
  }

  console.log("Done. Webhooks/backfill will sync to the local database.");
}

main().catch((err) => {
  console.error("Seed failed:", err.message);
  process.exit(1);
});
