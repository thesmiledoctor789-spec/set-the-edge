// Unit tests for the analytics envelope validation/normalization helpers.
//   node --test tests/analytics-envelope.test.mjs
// The helpers are pure TS with no runtime deps, so we bundle the module on the
// fly with esbuild and import it.

import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function loadEnvelope() {
  const outdir = mkdtempSync(path.join(tmpdir(), "analytics-env-"));
  const outfile = path.join(outdir, "analyticsEnvelope.mjs");
  await build({
    entryPoints: [
      path.join(__dirname, "..", "src", "lib", "analyticsEnvelope.ts"),
    ],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
  });
  return import(outfile);
}

const mod = await loadEnvelope();

test("isValidEventName accepts good names, rejects bad ones", () => {
  const { isValidEventName } = mod;
  assert.equal(isValidEventName("tool_viewed"), true);
  assert.equal(isValidEventName("account.created:v2"), true);
  assert.equal(isValidEventName(""), false);
  assert.equal(isValidEventName("has space"), false);
  assert.equal(isValidEventName("a".repeat(65)), false);
  assert.equal(isValidEventName(42), false);
  assert.equal(isValidEventName(undefined), false);
});

test("normalizeAccountState allows only the whitelist", () => {
  const { normalizeAccountState } = mod;
  for (const s of ["guest", "free", "founder", "premium"]) {
    assert.equal(normalizeAccountState(s), s);
  }
  assert.equal(normalizeAccountState("GUEST"), "guest");
  assert.equal(normalizeAccountState("admin"), null);
  assert.equal(normalizeAccountState(""), null);
  assert.equal(normalizeAccountState(null), null);
  assert.equal(normalizeAccountState(123), null);
});

test("normalizeReferrerHost extracts host from URLs and lowercases", () => {
  const { normalizeReferrerHost } = mod;
  assert.equal(normalizeReferrerHost("https://Google.com/search?q=x"), "google.com");
  assert.equal(normalizeReferrerHost("Reddit.com"), "reddit.com");
  assert.equal(normalizeReferrerHost("t.co"), "t.co");
  assert.equal(normalizeReferrerHost(""), null);
  assert.equal(normalizeReferrerHost(null), null);
});

test("normalizeEnvelope caps, lowercases and validates fields", () => {
  const { normalizeEnvelope } = mod;
  const env = normalizeEnvelope({
    anonymousVisitorId: "  vid-123  ",
    sessionId: "sess-9",
    source: "Reddit",
    medium: "Social",
    campaign: "Launch",
    tool: "Best Ball!!",
    accountState: "guest",
    referrerHost: "https://reddit.com/r/x",
    landingPage: "/best-ball/",
  });
  assert.equal(env.anonymousVisitorId, "vid-123");
  assert.equal(env.sessionId, "sess-9");
  assert.equal(env.source, "reddit");
  assert.equal(env.medium, "social");
  assert.equal(env.campaign, "Launch"); // not lowercased
  assert.equal(env.tool, "bestball"); // slug: lowercased, non-slug chars dropped
  assert.equal(env.accountState, "guest");
  assert.equal(env.referrerHost, "reddit.com");
  assert.equal(env.landingPage, "/best-ball/");
});

test("normalizeEnvelope defaults everything to null on empty/garbage input", () => {
  const { normalizeEnvelope } = mod;
  for (const input of [undefined, null, 42, "str", []]) {
    const env = normalizeEnvelope(input);
    for (const v of Object.values(env)) assert.equal(v, null);
  }
});

test("normalizeEnvelope enforces length caps", () => {
  const { normalizeEnvelope } = mod;
  const env = normalizeEnvelope({
    source: "s".repeat(200),
    landingPage: "p".repeat(1000),
  });
  assert.equal(env.source.length, 64);
  assert.equal(env.landingPage.length, 512);
});

test("normalizeProps clamps oversized props and rejects non-objects", () => {
  const { normalizeProps } = mod;
  assert.deepEqual(normalizeProps({ a: 1 }), { a: 1 });
  assert.deepEqual(normalizeProps([1, 2, 3]), {});
  assert.deepEqual(normalizeProps("x"), {});
  const big = { blob: "x".repeat(4000) };
  assert.deepEqual(normalizeProps(big), { truncated: true });
});

test("contextFromHeaders reads visitor + attribution headers defensively", () => {
  const { contextFromHeaders } = mod;
  const ctx = contextFromHeaders({
    "x-draftiqu-visitor": "vid-42",
    "x-draftiqu-attribution": JSON.stringify({
      source: "Twitter",
      campaign: "spring",
    }),
  });
  assert.equal(ctx.anonymousVisitorId, "vid-42");
  assert.equal(ctx.source, "twitter");
  assert.equal(ctx.campaign, "spring");

  // Malformed JSON attribution must not throw.
  const ctx2 = contextFromHeaders({
    "x-draftiqu-attribution": "{not json",
    "x-draftiqu-visitor": "vid-7",
  });
  assert.equal(ctx2.anonymousVisitorId, "vid-7");
  assert.equal(ctx2.source, null);

  // Absent headers -> all null.
  const ctx3 = contextFromHeaders(undefined);
  for (const v of Object.values(ctx3)) assert.equal(v, null);
});

test("body and attribution headers discard auth URL credentials before clipping", () => {
  const secret = "synthetic_envelope_credential";
  const url = `/callback?code=${secret}&__clerk_ticket=${secret}&utm_source=Email&tab=roster#access_token=${secret}`;
  const body = {
    anonymousVisitorId: "visitor-fixture",
    sessionId: "session-fixture",
    source: url,
    medium: url,
    campaign: url,
    content: url,
    term: url,
    landingPage: url,
    referrerHost: `https://user:${secret}@example.com/callback?code=${secret}`,
  };
  const input = JSON.stringify(body);
  for (const result of [
    mod.normalizeEnvelope(body),
    mod.contextFromHeaders({ "x-draftiqu-attribution": input }),
  ]) {
    assert.equal(JSON.stringify(result).includes(secret), false);
    assert.equal(result.anonymousVisitorId, "visitor-fixture");
    assert.equal(result.sessionId, "session-fixture");
    assert.equal(result.referrerHost, "example.com");
    assert.ok(result.landingPage.includes("tab=roster"));
    assert.ok(result.landingPage.includes("utm_source=Email"));
  }
  assert.equal(JSON.stringify(body), input, "caller data is not mutated");
});

test("recursive props sanitize URL strings and credential fields, preserving ordinary metrics", () => {
  const secret = "synthetic_props_credential";
  const props = {
    nested: [{ url: `/account?token=${secret}&tab=billing`, authCode: secret }],
    config: { authorization: `Bearer ${secret}`, access_token: secret },
    checkoutSessionId: "cs_fixture",
    priceId: "price_annual",
    subscriptionId: "sub_fixture",
    count: 3,
    enabled: false,
    ordinary: "Failed to load a roster",
  };
  const snapshot = JSON.stringify(props);
  const safe = mod.normalizeProps(props);
  assert.equal(JSON.stringify(safe).includes(secret), false);
  assert.ok(safe.nested[0].url.includes("tab=billing"));
  assert.equal(safe.checkoutSessionId, "cs_fixture");
  assert.equal(safe.subscriptionId, "sub_fixture");
  assert.equal(safe.priceId, "price_annual");
  assert.equal(safe.count, 3);
  assert.equal(safe.enabled, false);
  assert.equal(safe.ordinary, "Failed to load a roster");
  assert.equal(JSON.stringify(props), snapshot);
});
