import { strict as assert } from "node:assert";
import { test } from "node:test";
import { decideSleeperSync, startDeduplicatedJob } from "../src/lib/backgroundLeagueSync";
import { marketCooldownUntil } from "../src/lib/marketValues";

test("Sleeper admission uses successful freshness, not failed attempt time", () => {
  const now = Date.parse("2026-01-02T12:00:00Z");
  const success = new Date(now - 60_000).toISOString();
  assert.equal(decideSleeperSync(success, null, now).state, "SYNC_NOT_NEEDED");
  assert.equal(decideSleeperSync(null, null, now).state, "SYNC_ELIGIBLE");
  const attempt = { id: "r", status: "FAILED", startedAt: new Date(now - 600_000).toISOString(),
    completedAt: new Date(now - 360_000).toISOString(), error: "unavailable", counts: {} };
  assert.equal(decideSleeperSync(null, attempt, now).state, "SYNC_ELIGIBLE");
  assert.equal(decideSleeperSync(null, { ...attempt, completedAt: new Date(now - 1000).toISOString() }, now).state, "SYNC_FAILED");
  assert.equal(decideSleeperSync(null, { ...attempt, status: "RUNNING", startedAt: success }, now).state, "SYNC_ALREADY_RUNNING");
});

test("two simultaneous page admissions schedule exactly one job; terminal failure releases it", async () => {
  const jobs = new Map<string, Promise<void>>();
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const task = async () => { calls++; await gate; };
  assert.equal(startDeduplicatedJob("league-1", jobs, task), true);
  assert.equal(startDeduplicatedJob("league-1", jobs, task), false);
  assert.equal(startDeduplicatedJob("league-2", jobs, task), true);
  await Promise.resolve();
  assert.equal(calls, 2);
  release();
  await Promise.all([...jobs.values()]);
  assert.equal(startDeduplicatedJob("league-1", jobs, task), true);
  await Promise.all([...jobs.values()]);
  assert.equal(calls, 3);
});

test("Stats Guy UTC-day gate depends on successful retrieval, never a failed attempt", () => {
  const success = "2026-01-01T12:00:00.000Z";
  const failed = { status: "FAILED", startedAt: "2026-01-02T12:00:00.000Z", retryAfterSeconds: null as number | null };
  const successExpiry = Date.parse("2026-01-02T00:00:00Z");
  assert.equal(marketCooldownUntil(success, null), successExpiry);
  // Failed pulls have their own short backoff; they do not replace success.
  assert.equal(marketCooldownUntil(success, failed), Date.parse(failed.startedAt) + 5 * 60 * 1000);
  assert.equal(marketCooldownUntil(null, { ...failed, retryAfterSeconds: 90000 }), Date.parse(failed.startedAt) + 90000 * 1000);
  assert.equal(marketCooldownUntil(null, { ...failed, completedAt: "2026-01-02T12:10:00Z" }),
    Date.parse("2026-01-02T12:15:00Z"), "failure backoff starts on completion, not request start");
  assert.equal(marketCooldownUntil(null, { ...failed, status: "RUNNING" }), 0,
    "a running request is protected by the provider lock, not a false daily cooldown");
  assert.equal(marketCooldownUntil(null, null), 0);
  assert.equal(marketCooldownUntil("2026-01-02T11:00:00Z", failed), Date.parse("2026-01-03T00:00:00Z"));
  assert.equal(marketCooldownUntil("2026-01-01T23:59:59Z", null), Date.parse("2026-01-02T00:00:00Z"));
});