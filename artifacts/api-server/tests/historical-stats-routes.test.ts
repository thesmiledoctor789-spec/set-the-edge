import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { createRankingSetsRouter } from "../src/routes/rankingSets";
import { HistoricalStatsError } from "../src/lib/historicalStats";

const service = {
  list: async () => ({}), get: async () => ({}), create: async () => ({}),
  copy: async () => ({}), update: async () => ({}), order: async () => ({}),
  delete: async () => undefined,
} as any;

async function request(app: express.Express, path: string) {
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing address");
    return await fetch(`http://127.0.0.1:${address.port}${path}`);
  } finally {
    server.close();
  }
}

test("historical stats route is authenticated and passes owner/set/canonical identity", async () => {
  let args: unknown[] = [];
  const app = express();
  app.use("/rankings/sets", createRankingSetsRouter({
    service,
    getAuthenticatedUserId: () => "owner-1",
    requireCustomRankings: (_req, _res, next) => next(),
    getPlayerHistoricalStats: async (...values) => {
      args = values;
      return {
        canonicalPlayerId: "canonical-1", season: 2026, scoringFormat: "PPR",
        source: "ESPN", sourceStatus: "FRESH", fetchedAt: "2026-09-24T00:00:00Z",
        warning: null, games: [], career: [],
      };
    },
  }));
  const response = await request(app, "/rankings/sets/set-1/players/canonical-1/historical-stats");
  assert.equal(response.status, 200);
  assert.deepEqual(args, ["owner-1", "set-1", "canonical-1"]);
});

test("historical stats route rejects unauthenticated access before provider work", async () => {
  let called = false;
  const app = express();
  app.use("/rankings/sets", createRankingSetsRouter({
    service,
    getAuthenticatedUserId: () => null,
    requireCustomRankings: (_req, _res, next) => next(),
    getPlayerHistoricalStats: async () => { called = true; throw new Error("unexpected"); },
  }));
  const response = await request(app, "/rankings/sets/set-1/players/canonical-1/historical-stats");
  assert.equal(response.status, 401);
  assert.equal(called, false);
});

test("historical stats route preserves distinct safe identity and provider failures", async () => {
  for (const [error, status, message] of [
    [new HistoricalStatsError(404, "No trusted ESPN player ID is available for this player."), 404, "No trusted ESPN player ID"],
    [new HistoricalStatsError(502, "ESPN returned statistics in an unexpected format."), 502, "unexpected format"],
    [new HistoricalStatsError(503, "ESPN is temporarily unavailable. Please retry."), 503, "temporarily unavailable"],
  ] as const) {
    const app = express();
    app.use("/rankings/sets", createRankingSetsRouter({
      service,
      getAuthenticatedUserId: () => "owner-1",
      requireCustomRankings: (_req, _res, next) => next(),
      getPlayerHistoricalStats: async () => { throw error; },
    }));
    const response = await request(app, "/rankings/sets/set-1/players/canonical-1/historical-stats");
    assert.equal(response.status, status);
    assert.match((await response.json()).error, new RegExp(message));
  }
});