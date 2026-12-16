import app from "./app";
import { logger } from "./lib/logger";
// @ts-ignore plain JS service
import { keepWarm, stayUp } from "./public-service.mjs";

stayUp("public api");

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

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  // Read the published data before the first visitor asks, and keep it current.
  keepWarm();
});
