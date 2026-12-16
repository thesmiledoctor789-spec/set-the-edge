import assert from "node:assert/strict";
import test from "node:test";
import { isSuiteAdmin, suiteLoginEnabled, verifiedPrimaryEmail } from "./suite-auth";

const user = (over: Record<string, unknown> = {}) => ({
  id: "user_1",
  primaryEmailAddressId: "e1",
  emailAddresses: [
    { id: "e1", emailAddress: "Owner@Example.com", verification: { status: "verified" } },
    { id: "e2", emailAddress: "other@example.com", verification: { status: "verified" } },
  ],
  ...over,
});

test("suite login is off without Clerk keys and can be switched off", () => {
  assert.equal(suiteLoginEnabled({} as NodeJS.ProcessEnv), false);
  assert.equal(suiteLoginEnabled({ CLERK_SECRET_KEY: "x" } as NodeJS.ProcessEnv), true);
  assert.equal(suiteLoginEnabled({ CLERK_SECRET_KEY: "x", DIH_SUITE_LOGIN: "off" } as NodeJS.ProcessEnv), false);
});

test("only a verified primary email counts, lower-cased", () => {
  assert.equal(verifiedPrimaryEmail(user()), "owner@example.com");
  assert.equal(verifiedPrimaryEmail(user({ emailAddresses: [{ id: "e1", emailAddress: "owner@example.com", verification: { status: "unverified" } }] })), null);
  assert.equal(verifiedPrimaryEmail(user({ emailAddresses: [{ id: "e1", emailAddress: "owner@example.com", verification: null }] })), null);
  // A verified secondary address never stands in for the primary.
  assert.equal(verifiedPrimaryEmail(user({ primaryEmailAddressId: "missing" })), null);
  assert.equal(verifiedPrimaryEmail(user({ primaryEmailAddressId: null })), null);
});

test("admin is exactly the ADMIN_EMAIL account, and nobody when it is unset", () => {
  const env = (ADMIN_EMAIL?: string) => ({ ADMIN_EMAIL } as NodeJS.ProcessEnv);
  assert.equal(isSuiteAdmin({ id: "u", email: "owner@example.com" }, env(" Owner@Example.com ")), true);
  assert.equal(isSuiteAdmin({ id: "u", email: "someone@example.com" }, env("owner@example.com")), false);
  assert.equal(isSuiteAdmin({ id: "u", email: "owner@example.com.evil.test" }, env("owner@example.com")), false);
  assert.equal(isSuiteAdmin({ id: "u", email: "owner@example.com" }, env(undefined)), false);
  assert.equal(isSuiteAdmin({ id: "u", email: "" }, env("")), false);
  assert.equal(isSuiteAdmin(null, env("owner@example.com")), false);
});
