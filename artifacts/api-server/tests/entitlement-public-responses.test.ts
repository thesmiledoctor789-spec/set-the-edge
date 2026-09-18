import { strict as assert } from "node:assert";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import express, { type RequestHandler } from "express";
import { resolveFeatureAccess } from "@workspace/access/features";

// Exercise both actual public routers without contacting Clerk, Stripe, or a DB.
// Only entitlement persistence/loading is replaced with explicit test fixtures.
const require = createRequire(import.meta.url);
const fixtures = new Map<string, ReturnType<typeof fixture>>();
const ensuredUsers: string[] = [];
let server: Server;
let baseUrl = "";

function fixture(userId: string) {
  const premium = userId !== "free";
  return {
    authenticated: true,
    plan: userId === "founder" ? "founder" : premium ? "premium" : "free",
    isFounder: userId === "founder",
    isPremium: premium,
    premium,
    founderGrantedAt: null,
    subscriptionStatus: userId === "premium" ? "active" : null,
    subscriptionInterval: userId === "premium" ? "monthly" : null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    stripeCustomerId: "synthetic-customer",
    stripeSubscriptionId: "synthetic-subscription",
    founderDeadline: "2026-01-01T00:00:00Z",
    founderWindowOpen: false,
    features: resolveFeatureAccess(premium),
  };
}

async function loadRouter(name: "me" | "account"): Promise<RequestHandler> {
  const result = await build({
    entryPoints: [new URL(`../src/routes/${name}.ts`, import.meta.url).pathname],
    bundle: true,
    format: "cjs",
    platform: "node",
    packages: "external",
    write: false,
    plugins: [{
      name: "isolated-entitlements",
      setup(builder) {
        builder.onResolve({ filter: /^\.\.\/lib\/entitlements$/ }, () => ({
          path: "entitlement-fixtures",
          namespace: "fixture",
        }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: `
            export const ensureUser = (...args) => testDependencies.ensureUser(...args);
            export const getUserEntitlements = (...args) => testDependencies.getUserEntitlements(...args);
            export const recordAnalyticsEvent = async () => {};
          `,
          loader: "js",
        }));
      },
    }],
  });
  const module = { exports: {} as { default: RequestHandler } };
  new Function("require", "module", "exports", "testDependencies", result.outputFiles[0].text)(
    require, module, module.exports, {
      ensureUser: async (userId: string) => { ensuredUsers.push(userId); },
      getUserEntitlements: async (userId: string) => {
        const value = fixture(userId);
        fixtures.set(userId, value);
        return value;
      },
    },
  );
  return module.exports.default;
}

before(async () => {
  const app = express();
  app.use((req, _res, next) => {
    const userId = req.headers["x-test-clerk-user"] ?? null;
    Object.defineProperty(req, "auth", {
      value: () => ({
        tokenType: "session_token",
        isAuthenticated: userId !== null,
        userId,
        sessionClaims: userId ? { userId, sub: userId } : null,
      }),
    });
    next();
  });
  app.use("/api/me", await loadRouter("me"));
  app.use("/api/account", await loadRouter("account"));
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()));
});

for (const route of ["me", "account"]) {
  test(`${route} rejects anonymous entitlement reads`, async () => {
    const response = await fetch(`${baseUrl}/api/${route}/entitlements`);
    assert.equal(response.status, 401);
  });

  for (const userId of ["free", "premium", "founder", "comp"]) {
    test(`${route} hides retired feature and preserves all other ${userId} grants`, async () => {
      const response = await fetch(
        `${baseUrl}/api/${route}/entitlements?userId=premium&premium=true`,
        { headers: { "x-test-clerk-user": userId } },
      );
      assert.equal(response.status, 200);
      const body = await response.json() as Record<string, any>;
      const source = fixtures.get(userId)!;
      const { vegasValue: retired, ...expectedFeatures } = source.features;
      assert.equal(Object.hasOwn(body.features, "vegasValue"), false);
      assert.deepEqual(body.features, expectedFeatures);
      assert.equal(body.features.myLeagues, true);
      assert.equal(body.features.liveDraftSync, userId !== "free");
      assert.equal(body.features.advancedTradeAnalysis, false);
      assert.equal(body.features.expandedLeagueAnalytics, false);
      assert.equal(body.premium, source.premium);
      assert.equal(body.plan, source.plan);
      assert.equal(ensuredUsers.at(-1), userId);
      assert.equal(Object.hasOwn(body, "stripeCustomerId"), false);
      assert.equal(Object.hasOwn(body, "stripeSubscriptionId"), false);
      // The serializer must not mutate/remove dormant backend access.
      assert.equal(Object.hasOwn(source.features, "vegasValue"), true);
      assert.equal(retired, userId !== "free");
      if (route === "me") {
        const {
          stripeCustomerId: _customer,
          stripeSubscriptionId: _subscription,
          features: _features,
          ...expectedState
        } = source;
        assert.deepEqual(body, { ...expectedState, features: expectedFeatures });
      }
    });
  }
}