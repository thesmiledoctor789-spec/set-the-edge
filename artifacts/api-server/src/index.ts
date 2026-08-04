import { runMigrations } from "stripe-replit-sync";
import app from "./app";
import { logger } from "./lib/logger";
import { getStripeSync } from "./stripeClient";
import { initAppDb } from "./lib/initDb";
import { startAdpScheduler } from "./lib/adpScheduler";
import { startWinOddsScheduler } from "./lib/winOdds/scheduler";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

/**
 * Initialize Stripe schema, managed webhook, and data sync on startup.
 * Failures are logged but do not kill the server — the rest of the API
 * (drafts, feedback, odds) must stay available even if Stripe is down.
 */
async function initStripe() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    logger.warn("DATABASE_URL missing — skipping Stripe init");
    return;
  }
  try {
    await initAppDb();
    logger.info("Initializing Stripe schema...");
    await runMigrations({
      databaseUrl,
      logger: {
        info: (msg: string) => logger.info(`[stripe-migrations] ${msg}`),
        warn: (msg: string) => logger.warn(`[stripe-migrations] ${msg}`),
        error: (err: unknown, msg: string) => logger.error({ err }, `[stripe-migrations] ${msg}`),
      },
    });

    const stripeSync = await getStripeSync();

    const webhookBaseUrl = `https://${process.env.REPLIT_DOMAINS?.split(",")[0]}`;
    const webhookResult: any = await stripeSync.findOrCreateManagedWebhook(
      `${webhookBaseUrl}/api/stripe/webhook`,
    );
    logger.info(
      { webhook: webhookResult?.webhook?.url ?? webhookResult?.url ?? "setup complete" },
      "Stripe webhook configured",
    );

    stripeSync
      .syncBackfill({ object: "all" })
      .then(() => logger.info("Stripe data synced"))
      .catch((err) => logger.error({ err }, "Error syncing Stripe data"));
  } catch (err) {
    logger.error({ err }, "Failed to initialize Stripe — billing disabled until restart");
  }
}

await initStripe();

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  startAdpScheduler();
  startWinOddsScheduler();
});
