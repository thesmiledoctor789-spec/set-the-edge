import app from "./app";
import { logger } from "./lib/logger";
import { startJobScheduler } from "./lib/jobs-worker";
import { pool } from "@workspace/dih-db";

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

// Data-only bootstrap, once per environment. Schema changes are applied by
// Publish, not at startup. A blank allowlist never grants creator access.
await pool.query(`WITH first_run AS (
  INSERT INTO settings(key,value) VALUES('trusted_creator_bootstrap','true'::jsonb)
  ON CONFLICT(key) DO NOTHING RETURNING key)
  INSERT INTO creators(name,slug,creator_access_enabled)
  SELECT 'Rob (ProFanatics)','profanatics',false FROM first_run
  ON CONFLICT(slug) DO NOTHING`);
app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  void startJobScheduler().catch(err=>{logger.fatal({err},"Cannot initialize durable schedulers");process.exit(1);});
});
