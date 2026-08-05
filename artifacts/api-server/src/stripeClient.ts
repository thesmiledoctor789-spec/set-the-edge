import Stripe from "stripe";
import { StripeSync } from "stripe-replit-sync";

/**
 * Fetches Stripe credentials from the Replit connection API.
 * Not cached -- tokens can rotate, so fetch fresh each time.
 */
async function getStripeCredentials(): Promise<{
  secretKey: string;
  webhookSecret?: string;
}> {
  const hostname = process.env.REPLIT_CONNECTORS_HOSTNAME;
  const xReplitToken = process.env.REPL_IDENTITY
    ? "repl " + process.env.REPL_IDENTITY
    : process.env.WEB_REPL_RENEWAL
      ? "depl " + process.env.WEB_REPL_RENEWAL
      : null;

  if (!hostname || !xReplitToken) {
    throw new Error(
      "Missing Replit environment variables. " +
        "Ensure the Stripe integration is connected via the Integrations tab.",
    );
  }

  const resp = await fetch(
    `https://${hostname}/api/v2/connection?include_secrets=true&connector_names=stripe`,
    {
      headers: { Accept: "application/json", X_REPLIT_TOKEN: xReplitToken },
      signal: AbortSignal.timeout(10_000),
    },
  );

  if (!resp.ok) {
    throw new Error(
      `Failed to fetch Stripe credentials: ${resp.status} ${resp.statusText}`,
    );
  }

  const data = (await resp.json()) as any;
  const items: any[] = data.items ?? [];
  // The API can return BOTH the development and production connections.
  // Pick the one matching the current runtime environment — items[0] is
  // not guaranteed to be the right one (it was the dev/test connection
  // even in deployments, which made production use the test key).
  // Fail closed: never fall back to another environment's connection —
  // that could hand a test key to production (and vice versa).
  const wantEnv = process.env.REPLIT_DEPLOYMENT ? "production" : "development";
  const item = items.find((it) => it.environment === wantEnv);
  const settings = item?.settings;
  const secretKey = settings?.secret ?? settings?.secret_key;

  if (!secretKey) {
    throw new Error(
      `Stripe integration has no ${wantEnv} connection with a secret key. ` +
        "Connect Stripe for this environment via the Integrations tab.",
    );
  }

  return {
    secretKey,
    webhookSecret: settings.webhook_secret,
  };
}

/**
 * Returns whether the currently connected Stripe key is live-mode or
 * test-mode. Used at startup to detect account/mode switches so stale sync
 * cursors and mirrored data from the other mode can be reset.
 */
export async function getStripeKeyMode(): Promise<"live" | "test"> {
  const { secretKey } = await getStripeCredentials();
  return secretKey.startsWith("sk_live") || secretKey.startsWith("rk_live")
    ? "live"
    : "test";
}

/**
 * Returns a fresh authenticated Stripe client.
 * Not cached -- fetches credentials on every call so rotated keys are picked up.
 */
export async function getUncachableStripeClient(): Promise<Stripe> {
  const { secretKey } = await getStripeCredentials();
  return new Stripe(secretKey);
}

/**
 * Returns a fresh StripeSync instance for webhook processing and data sync.
 * Not cached -- fetches credentials on every call so rotated keys are picked up.
 */
export async function getStripeSync(): Promise<StripeSync> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL environment variable is required");
  }

  const { secretKey, webhookSecret } = await getStripeCredentials();
  return new StripeSync({
    poolConfig: { connectionString: databaseUrl },
    stripeSecretKey: secretKey,
    stripeWebhookSecret: webhookSecret ?? "",
  });
}
