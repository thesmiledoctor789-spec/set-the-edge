import { strict as assert } from "node:assert";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import express from "express";
import { resolveFeatureAccess } from "@workspace/access/features";
import type { UserEntitlements } from "../src/lib/entitlements.ts";
import { createEntitlementMiddleware } from "../src/middlewares/entitlements.ts";
import { createAccountRouter } from "../src/routes/account.ts";

process.env.DATABASE_URL ??= "postgres://entitlement-test.invalid/draftiqu";

let server: Server;
let baseUrl = "";
const loadedUserIds: string[] = [];

function fixture(premium: boolean): UserEntitlements {
  return {
    authenticated: true,
    plan: premium ? "premium" : "free",
    isFounder: false,
    isPremium: premium,
    premium,
    founderGrantedAt: null,
    subscriptionStatus: premium ? "active" : null,
    subscriptionInterval: premium ? "monthly" : null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    founderDeadline: new Date(0).toISOString(),
    founderWindowOpen: false,
    features: resolveFeatureAccess(premium),
  } as UserEntitlements;
}

before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const header = req.headers["x-test-clerk-user"];
    const userId = typeof header === "string" ? header : null;
    Object.defineProperty(req, "auth", {
      configurable: true,
      value: () => ({
        tokenType: "session_token",
        isAuthenticated: userId !== null,
        userId,
        sessionClaims: userId ? { userId, sub: userId } : null,
      }),
    });
    next();
  });

  const loader = async (userId: string) => {
    loadedUserIds.push(userId);
    return fixture(userId === "premium-user");
  };
  const { requireEntitlement, requireFeature } =
    createEntitlementMiddleware(loader);
  const unavailable = createEntitlementMiddleware(async () => {
    throw new Error("billing database offline");
  });

  app.all(
    "/premium-action",
    requireEntitlement("premium"),
    (_req, res) => res.json({ ok: true }),
  );
  app.get(
    "/vegas-action",
    requireFeature("vegasValue"),
    (_req, res) => res.json({ ok: true }),
  );
  app.use(
    "/api/account",
    createAccountRouter({
      ensureUser: async () => {},
      getUserEntitlements: loader,
    }),
  );
  app.get(
    "/free-action",
    requireFeature("myLeagues"),
    (_req, res) => res.json({ ok: true }),
  );
  app.get(
    "/unknown-action",
    requireFeature("__proto__"),
    (_req, res) => res.json({ ok: true }),
  );
  app.get(
    "/unknown-entitlement",
    requireEntitlement("unsupported" as "premium"),
    (_req, res) => res.json({ ok: true }),
  );
  app.get(
    "/coming-soon-action",
    requireFeature("advancedTradeAnalysis"),
    (_req, res) => res.json({ ok: true }),
  );
  app.get(
    "/unavailable-premium-action",
    unavailable.requireFeature("vegasValue"),
    (_req, res) => res.json({ ok: true }),
  );
  app.get(
    "/unavailable-free-action",
    unavailable.requireFeature("myLeagues"),
    (_req, res) => res.json({ ok: true }),
  );

  server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
});

async function request(
  path: string,
  userId?: string,
  method = "GET",
  body?: unknown,
) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(userId ? { "x-test-clerk-user": userId } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

test("premium middleware authenticates before checking access", async () => {
  assert.equal((await request("/premium-action")).status, 401);
});

test("unsupported runtime entitlements deny access even to premium users", async () => {
  loadedUserIds.length = 0;
  assert.equal((await request("/unknown-entitlement")).status, 401);
  assert.equal((await request("/unknown-entitlement", "premium-user")).status, 403);
  assert.deepEqual(loadedUserIds, []);
});

test("account endpoint returns only the authenticated user's own state", async () => {
  assert.equal((await request("/api/account/entitlements")).status, 401);

  loadedUserIds.length = 0;
  const freeResponse = await request(
    "/api/account/entitlements?userId=premium-user&premium=true",
    "free-user",
  );
  assert.equal(freeResponse.status, 200);
  const freeBody = (await freeResponse.json()) as {
    authenticated: boolean;
    plan: string;
    premium: boolean;
    features: Record<string, boolean>;
  };
  assert.deepEqual(loadedUserIds, ["free-user"]);
  assert.equal(freeBody.authenticated, true);
  assert.equal(freeBody.plan, "free");
  assert.equal(freeBody.premium, false);
  assert.equal(Object.hasOwn(freeBody.features, "vegasValue"), false);
  assert.equal(freeBody.features.myLeagues, true);
  assert.equal(freeBody.features.liveDraftSync, false);

  const premiumResponse = await request(
    "/api/account/entitlements",
    "premium-user",
  );
  assert.equal(premiumResponse.status, 200);
  const premiumBody = (await premiumResponse.json()) as {
    plan: string;
    premium: boolean;
    features: Record<string, boolean>;
  };
  assert.equal(premiumBody.plan, "premium");
  assert.equal(premiumBody.premium, true);
  assert.equal(Object.hasOwn(premiumBody.features, "vegasValue"), false);
  assert.equal(premiumBody.features.liveDraftSync, true);
  assert.equal(premiumBody.features.advancedTradeAnalysis, false);
  const { vegasValue: _retired, ...expectedFeatures } = resolveFeatureAccess(true);
  assert.deepEqual(premiumBody.features, expectedFeatures);
});

test("premium action uses only the authenticated user's trusted state", async () => {
  loadedUserIds.length = 0;
  assert.equal(
    (await request("/premium-action?userId=premium-user", "free-user")).status,
    403,
  );
  assert.deepEqual(loadedUserIds, ["free-user"]);

  assert.equal(
    (
      await request("/premium-action", "free-user", "POST", {
        premium: true,
      })
    ).status,
    403,
  );
  assert.equal(
    (await request("/premium-action", "premium-user")).status,
    200,
  );
});

test("feature middleware fails closed for prototype and coming-soon names", async () => {
  assert.equal((await request("/unknown-action")).status, 401);
  assert.equal((await request("/unknown-action", "premium-user")).status, 403);
  assert.equal(
    (await request("/coming-soon-action", "premium-user")).status,
    403,
  );
});

test("free features do not depend on billing availability", async () => {
  loadedUserIds.length = 0;
  assert.equal((await request("/free-action", "free-user")).status, 200);
  assert.deepEqual(loadedUserIds, []);
  assert.equal((await request("/vegas-action", "free-user")).status, 403);
  assert.equal((await request("/vegas-action", "premium-user")).status, 200);
  assert.equal(
    (await request("/unavailable-premium-action", "premium-user")).status,
    503,
  );
  assert.equal(
    (await request("/unavailable-free-action", "free-user")).status,
    200,
  );
});