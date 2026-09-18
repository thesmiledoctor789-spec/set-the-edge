import assert from "node:assert/strict";
import { test } from "node:test";
import pino from "pino";
import { recordAnalyticsEvent } from "../src/lib/entitlements.ts";
import { serializeRequestForLog, telemetryLogHooks } from "../src/lib/logger.ts";
import { Pool } from "pg";
import feedbackRouter from "../src/routes/feedback.ts";

function captureLogger() {
  const lines: string[] = [];
  const logger = pino({ hooks: telemetryLogHooks }, {
    write(line: string) { lines.push(line); },
  });
  return { logger, lines };
}

test("Pino output sanitizes serialized error/message/config copies and child bindings", () => {
  const secret = "synthetic_logging_credential";
  const url = `https://example.com/callback?code=${secret}&tab=roster`;
  const err = Object.assign(new Error(`Request failed: ${url}`), {
    url,
    config: { url, headers: { authorization: `Bearer ${secret}` } },
    cause: new Error(`Callback rejected: /callback?__clerk_ticket=${secret}&tab=roster`),
  });
  const before = { message: err.message, stack: err.stack, config: JSON.stringify(err.config) };
  const { logger, lines } = captureLogger();
  logger.error({ err, details: { redirects: [url] }, requestId: "request-fixture" }, `Failed ${url}`);
  logger.warn(`Could not load ${url}`);
  logger.info("URL %s", url);
  logger.child({ callback: url }).error(err);
  assert.equal(lines.length, 4);
  assert.equal(lines.join("").includes(secret), false, "no credential may reach the transport");
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.requestId, "request-fixture");
  assert.equal(entry.err.type, "Error");
  assert.ok(entry.err.message.includes("Request failed"));
  assert.ok(entry.err.stack.includes("Error"));
  assert.ok(entry.err.config.url.includes("tab=roster"));
  assert.equal(err.message, before.message);
  assert.equal(err.stack, before.stack);
  assert.equal(JSON.stringify(err.config), before.config);
});

test("ordinary errors and navigation context remain useful", () => {
  const { logger, lines } = captureLogger();
  logger.error({
    err: Object.assign(new Error("Database temporarily unavailable"), { code: "ECONNRESET" }),
    status: 503, clerkUserId: "user_fixture",
  }, "Retry later");
  logger.info({ url: "/league?tab=roster&week=4", count: 2 }, "league_viewed");
  const error = JSON.parse(lines[0]);
  assert.equal(error.err.message, "Database temporarily unavailable");
  assert.equal(error.err.code, "ECONNRESET");
  assert.equal(error.status, 503);
  assert.equal(error.clerkUserId, "user_fixture");
  assert.equal(error.msg, "Retry later");
  const ordinary = JSON.parse(lines[1]);
  assert.equal(ordinary.url, "/league?tab=roster&week=4");
  assert.equal(ordinary.count, 2);
});

test("request logging strips all query data without modifying the forwarded request", () => {
  const request = {
    id: "request-fixture",
    method: "GET",
    url: "/api/__clerk/callback?code=synthetic_forwarded_credential&tab=roster",
    headers: { authorization: "Bearer synthetic_forwarded_authorization", cookie: "session=fixture" },
  };
  const before = JSON.stringify(request);
  const { logger, lines } = captureLogger();
  logger.info({ req: serializeRequestForLog(request) }, "request completed");
  assert.deepEqual(JSON.parse(lines[0]).req, {
    id: "request-fixture", method: "GET", url: "/api/__clerk/callback",
  });
  assert.equal(JSON.stringify(request), before);
  assert.equal(lines[0].includes("synthetic_forwarded"), false);
});

test("internal analytics bypasses are sanitized at BOTH log and database boundaries", async () => {
  for (const userId of [null, "user_fixture"]) {
    const secret = "synthetic_sink_credential";
    const props = {
      nested: { url: `/callback?access_token=${secret}&week=4`, token: secret },
      status: "active", priceId: "price_annual", checkoutSessionId: "cs_fixture",
    };
    const ctx = {
      anonymousVisitorId: "visitor-fixture", sessionId: "session-fixture",
      landingPage: `/callback?__clerk_ticket=${secret}&tab=billing`,
      campaign: `https://example.com/?code=${secret}&utm_campaign=launch`,
      accountState: "premium",
    };
    const original = JSON.stringify({ props, ctx });
    const calls: unknown[][] = [];
    const logRecords: unknown[] = [];
    const capture = captureLogger();
    // Capture logger arguments too: the database boundary must not rely on Pino.
    const logger = {
      info(record: unknown) { logRecords.push(record); capture.logger.info(record); },
      warn(record: unknown) { logRecords.push(record); capture.logger.warn(record); },
    };
    const database = { async query(_sql: string, values: unknown[]) {
      calls.push(values);
      return { rows: [] };
    } };
    await recordAnalyticsEvent("subscription_started", userId, props, ctx, {
      database: database as any, logger: logger as any,
    });
    assert.equal(calls.length, 1);
    assert.equal(JSON.stringify(calls).includes(secret), false);
    assert.equal(JSON.stringify(logRecords).includes(secret), false);
    assert.equal(capture.lines.join("").includes(secret), false);
    assert.equal(calls[0][0], "subscription_started");
    assert.equal(calls[0][1], userId);
    assert.equal(calls[0][3], "visitor-fixture");
    assert.equal(calls[0][4], ctx.sessionId);
    assert.equal(JSON.parse(capture.lines[0]).analytics.ctx.sessionId, ctx.sessionId);
    assert.equal(calls[0][12], "premium");
    const persistedProps = JSON.parse(calls[0][2] as string);
    assert.equal(persistedProps.status, "active");
    assert.equal(persistedProps.priceId, "price_annual");
    assert.equal(persistedProps.checkoutSessionId, "cs_fixture");
    assert.ok(persistedProps.nested.url.includes("week=4"));
    assert.equal(JSON.stringify({ props, ctx }), original);
  }
});

test("feedback storage sanitizes page only, leaving intentional user message text untouched", async (t) => {
  const secret = "synthetic_feedback_credential";
  const page = `/callback?code=${secret}&tab=roster`;
  const message = `My sign-in failed at ${page}`;
  const inserts: unknown[][] = [];
  t.mock.method(Pool.prototype, "query", async (_sql: string, values: unknown[]) => {
    inserts.push(values);
    return { rows: [] };
  });
  // Invoke the existing POST handler after its auth middleware. No network or DB.
  const route = (feedbackRouter as any).stack.find((layer: any) =>
    layer.route?.path === "/" && layer.route.methods.post,
  ).route;
  const handler = route.stack.at(-1).handle;
  let status = 200;
  let result: unknown;
  const response = {
    status(code: number) { status = code; return this; },
    json(value: unknown) { result = value; return this; },
  };
  await handler({
    ip: "192.0.2.17",
    headers: {},
    body: { message, page },
  }, response);
  assert.equal(status, 200);
  assert.deepEqual(result, { ok: true });
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0][2], message);
  assert.equal(String(inserts[0][5]).includes(secret), false);
  assert.ok(String(inserts[0][5]).includes("tab=roster"));
});