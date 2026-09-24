import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import express from "express";
import { resolveFeatureAccess } from "@workspace/access/features";
import type { UserEntitlements } from "../src/lib/entitlements";
import { RankingSetError, type RankingSetsService } from "../src/lib/rankingSets";
import { createEntitlementMiddleware } from "../src/middlewares/entitlements";
import { createRankingSetsRouter } from "../src/routes/rankingSets";
import { createRankingsRouter } from "../src/routes/rankings";

test("custom-ranking routes enforce current entitlement on every direct request without gating market rankings", async () => {
  const calls: string[] = [];
  const subscription = new Map([["member", false], ["other", true]]);
  const service = Object.fromEntries(
    ["list", "get", "create", "update", "copy", "order", "delete"].map(method => [
      method,
      async (owner: string, setId?: string) => {
        calls.push(`${method}:${owner}`);
        if (method !== "list" && method !== "create" && setId === "foreign") {
          throw new RankingSetError(404, "Ranking set not found.");
        }
        return method === "delete" ? undefined : { ok: true };
      },
    ]),
  ) as unknown as RankingSetsService;
  const protectedRead = async (owner: string, setId: string) => {
    calls.push(`history:${owner}`);
    if (setId === "foreign") throw new RankingSetError(404, "Ranking set not found.");
    return { ok: true };
  };
  const status = async (owner: string, setId: string) => {
    await protectedRead(owner, setId);
    return {
      rankingSetId: setId, currentRevision: 1, publicationDate: null, publishedAt: null,
      sourceRevision: null, status: "NO_PUBLICATION" as const, canPublish: true, timezone: "UTC" as const,
    };
  };
  const publish = async (owner: string, setId: string) => {
    await protectedRead(owner, setId);
    return {
      snapshotId: "snapshot-1", publicationDate: "2026-09-24",
      publishedAt: "2026-09-24T17:00:00.000Z", sourceRevision: 1, status: "created" as const,
    };
  };
  const history = async (owner: string, setId: string) => {
    await protectedRead(owner, setId);
    return { rankingSetId: setId, canonicalPlayerId: "player", timezone: "UTC" as const, history: [] };
  };
  const stats = async (owner: string, setId: string) => {
    await protectedRead(owner, setId);
    return {
      canonicalPlayerId: "player", season: 2026, scoringFormat: "PPR",
      source: "ESPN", sourceStatus: "FRESH", fetchedAt: "2026-09-24T00:00:00Z",
      warning: null, games: [], career: [],
    };
  };
  const auth = (req: express.Request) => {
    const user = req.headers["x-test-user"];
    return typeof user === "string" ? user : null;
  };
  const guard = createEntitlementMiddleware(async userId => {
    const premium = subscription.get(userId) === true;
    return {
      premium,
      features: resolveFeatureAccess(premium),
    } as UserEntitlements;
  }).requireFeature("customRankings");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const userId = auth(req);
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
  app.use("/api/rankings", createRankingsRouter({
    getAuthenticatedUserId: auth,
    getBaseline: async () => ({ market: true }) as never,
  }));
  app.use("/api/rankings/sets", createRankingSetsRouter({
    service,
    getAuthenticatedUserId: auth,
    requireCustomRankings: guard,
    publishRankingSet: publish,
    getRankingPublicationStatus: status,
    getRankingPlayerHistory: history,
    getPlayerHistoricalStats: stats as never,
  }));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}/api/rankings`;
    const request = (user: string | null, method: string, path: string, body?: object) =>
      fetch(`${base}${path}`, {
        method,
        headers: {
          ...(user ? { "x-test-user": user } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    const routes: Array<[string, string, object?]> = [
      ["GET", "/sets"],
      ["POST", "/sets", {}],
      ["GET", "/sets/mine"],
      ["PATCH", "/sets/mine", {}],
      ["POST", "/sets/mine/copy", {}],
      ["PUT", "/sets/mine/order", {}],
      ["POST", "/sets/mine/publish", {}],
      ["GET", "/sets/mine/publication-status"],
      ["GET", "/sets/mine/players/player/history"],
      ["GET", "/sets/mine/players/player/historical-stats"],
      ["DELETE", "/sets/mine?expectedRevision=1"],
    ];
    assert.equal((await request(null, "GET", "/sets")).status, 401);
    assert.equal((await request("member", "GET", "/baseline")).status, 200);
    for (const [method, path, body] of routes) {
      const response = await request("member", method, path, body);
      assert.equal(response.status, 403, `${method} ${path}`);
      assert.deepEqual(await response.json(), { error: "Premium access required" });
    }
    assert.deepEqual(calls, []);

    // Entitlement changes take effect on the next request; no ranking data is touched.
    subscription.set("member", true);
    for (const [method, path, body] of routes) {
      const response = await request("member", method, path, body);
      assert.equal(response.status, method === "DELETE" ? 204 : method === "POST" && (path === "/sets" || path.endsWith("/copy")) ? 201 : 200, `${method} ${path}`);
    }
    assert.equal(calls.length, routes.length);
    for (const [method, suffix, body] of [
      ["GET", "", undefined],
      ["PATCH", "", {}],
      ["POST", "/copy", {}],
      ["PUT", "/order", {}],
      ["POST", "/publish", {}],
      ["GET", "/publication-status", undefined],
      ["GET", "/players/player/history", undefined],
      ["GET", "/players/player/historical-stats", undefined],
      ["DELETE", "?expectedRevision=1", undefined],
    ] as Array<[string, string, object?]>) {
      const response = await request("other", method, `/sets/foreign${suffix}`, body);
      assert.equal(response.status, 404, `${method} ${suffix}`);
    }
    subscription.set("member", false);
    assert.equal((await request("member", "GET", "/sets/mine")).status, 403);
    assert.equal((await request("member", "GET", "/baseline")).status, 200);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});