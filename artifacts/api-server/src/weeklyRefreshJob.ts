import { logger } from "./lib/logger.js";
import { triggerWeeklyRefresh } from "./lib/playerProps/scheduler.js";
import { pool } from "@workspace/db";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required for the weekly odds scheduled job");
}
if (!process.env.SPORTSGAMEODDS_API_KEY) {
  throw new Error(
    "SPORTSGAMEODDS_API_KEY is required for the weekly odds scheduled job",
  );
}

try {
  const result = await triggerWeeklyRefresh("scheduled-deployment");
  logger.info({ result }, "[weekly-odds] scheduled deployment completed");
} finally {
  await pool.end();
}
