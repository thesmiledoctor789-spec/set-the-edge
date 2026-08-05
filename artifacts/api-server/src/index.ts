import { runMigrations } from "stripe-replit-sync";
import app from "./app";
import { logger } from "./lib/logger";
import { getStripeSync, getStripeKeyMode } from "./stripeClient";
import { Pool } from "pg";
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

    // Detect a Stripe key-mode switch (test ↔ live). The sync's incremental
    // cursors are keyed by account id, which is IDENTICAL for test and live
    // mode — so after switching to live keys, cursors saved while syncing
    // test data make the sync skip live objects created before the cursor.
    // On a mode switch, wipe the cursors (forces a full backfill) and purge
    // mirrored rows from the other mode so billing never reads stale prices.
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const mode = await getStripeKeyMode();
      const isLive = mode === "live";
      await pool.query(
        `CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT)`,
      );
      const prev =
        (await pool.query(`SELECT value FROM app_meta WHERE key = 'stripe_key_mode'`))
          .rows[0]?.value ?? null;
      let mismatch = prev !== null && prev !== mode;
      if (!mismatch) {
        // Data-based fallback for deploys that predate the marker: mirrored
        // prices exist but none match the current key mode.
        const { rows } = await pool.query(
          `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE livemode = $1)::int AS matching
           FROM stripe.prices`,
          [isLive],
        );
        mismatch = rows[0].total > 0 && rows[0].matching === 0;
      }
      if (mismatch) {
        logger.warn({ mode, prev }, "Stripe key mode changed — resetting sync cursors and stale mirrored data");
        await pool.query(`DELETE FROM stripe._sync_status`);
        for (const table of [
          "prices", "products", "plans", "customers", "subscriptions",
          "invoices", "charges", "payment_intents", "checkout_sessions",
        ]) {
          await pool
            .query(`DELETE FROM stripe.${table} WHERE livemode = $1`, [!isLive])
            .catch(() => {}); // table may not have livemode / may be empty
        }
      }
      await pool.query(
        `INSERT INTO app_meta (key, value) VALUES ('stripe_key_mode', $1)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [mode],
      );
    } finally {
      await pool.end();
    }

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
