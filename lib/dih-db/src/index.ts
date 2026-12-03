import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DIH_DATABASE_URL) {
  throw new Error(
    "DIH_DATABASE_URL must be set. Did It Hit? keeps its own database until the suite databases are merged; it never falls back to DATABASE_URL.",
  );
}

export const pool = new Pool({ connectionString: process.env.DIH_DATABASE_URL, connectionTimeoutMillis: 10000, statement_timeout: 30000 });
// pg emits idle-client disconnects on the pool. Without a listener Node exits,
// leaving a claimed job running until its watchdog recovers it.
pool.on("error", error => {
  console.error(JSON.stringify({event:"database_pool_error",message:error.message,stack:error.stack}));
});
// Checked-out clients can also emit asynchronous errors outside a query promise.
pool.on("connect", client => {
  client.on("error", error => {
    console.error(JSON.stringify({event:"database_client_error",message:error.message,stack:error.stack}));
  });
});
export const db = drizzle(pool, { schema });

export * from "./schema";
export type { PoolClient } from "pg";
