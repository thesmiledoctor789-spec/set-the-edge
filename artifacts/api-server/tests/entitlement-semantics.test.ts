import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { resolveEntitlementPlan } from "../src/lib/entitlements.ts";

test("founder and comp access remain trusted premium states", () => {
  assert.equal(
    resolveEntitlementPlan({
      isFounder: true,
      compPremium: false,
      subscriptionStatus: "canceled",
    }),
    "founder",
  );
  assert.equal(
    resolveEntitlementPlan({
      isFounder: false,
      compPremium: true,
      subscriptionStatus: "canceled",
    }),
    "premium",
  );
});

test("cancellation and past-due subscription semantics remain unchanged", () => {
  assert.equal(
    resolveEntitlementPlan({
      isFounder: false,
      compPremium: false,
      subscriptionStatus: "active",
    }),
    "premium",
  );
  assert.equal(
    resolveEntitlementPlan({
      isFounder: false,
      compPremium: false,
      subscriptionStatus: "past_due",
    }),
    "premium",
  );
  assert.equal(
    resolveEntitlementPlan({
      isFounder: false,
      compPremium: false,
      subscriptionStatus: "canceled",
    }),
    "free",
  );
});

test("a newer canceled row cannot mask a live subscription", async () => {
  const source = await readFile(
    new URL("../src/lib/entitlements.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /ORDER BY CASE WHEN status IN \('active', 'trialing', 'past_due'\) THEN 0 ELSE 1 END/,
  );
});