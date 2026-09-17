import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test, mock } from "node:test";
import { Pool } from "pg";
import { initAppDb } from "../src/lib/initDb";

test("production startup never runs the legacy public-schema bootstrap", async () => {
  const original = process.env.NODE_ENV;
  const query = mock.method(Pool.prototype, "query", () => {
    throw new Error("Production bootstrap must not query or mutate the database");
  });
  try {
    process.env.NODE_ENV = "production";
    await initAppDb();
    assert.equal(query.mock.callCount(), 0);
  } finally {
    query.mock.restore();
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  }
});

test("standalone public app_meta DDL stays development-only; Stripe setup remains separate", async () => {
  const source = await readFile(new URL("../src/index.ts", import.meta.url), "utf8");
  assert.match(source, /if \(process\.env\.NODE_ENV !== "production"\) \{\s*await client\.query\(\s*`CREATE TABLE IF NOT EXISTS app_meta/);
  assert.equal((source.match(/CREATE TABLE IF NOT EXISTS app_meta/g) || []).length, 1);
  assert.match(source, /await runMigrations\(\{/);
});